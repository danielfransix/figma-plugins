"use strict";
// File helpers: native file dialog (file.pick) and uploads (file.upload).
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const childProcess = require("child_process");
const { resolveDataDir } = require("./data-root");

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_NAME = 120;
const PICK_TIMEOUT_MS = 2 * 60 * 1000;

const WIN_SCRIPT = [
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
  "Add-Type -AssemblyName System.Windows.Forms",
  "$owner = New-Object System.Windows.Forms.Form",
  "$owner.TopMost = $true",
  "$owner.ShowInTaskbar = $false",
  "$owner.Opacity = 0",
  "$owner.StartPosition = 'CenterScreen'",
  "$owner.Size = New-Object System.Drawing.Size(1, 1)",
  "$owner.Show()",
  "$owner.Activate()",
  "$d = New-Object System.Windows.Forms.OpenFileDialog",
  "$d.Multiselect = $true",
  "$d.Title = 'Attach files'",
  "if ($env:FIGLINK_PICK_DIR -and (Test-Path -LiteralPath $env:FIGLINK_PICK_DIR -PathType Container)) { $d.InitialDirectory = $env:FIGLINK_PICK_DIR }",
  "if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { $d.FileNames | ForEach-Object { [Console]::Out.WriteLine($_) } }",
  "$owner.Close()",
].join("; ");

// Escape separators before returning paths: POSIX filenames may contain newlines
// or trailing spaces, so plain trimmed lines do not preserve a Mac selection.
const MAC_SCRIPT = [
  "on replaceText(findText, replacement, sourceText)",
  "set previousDelimiters to AppleScript's text item delimiters",
  "set AppleScript's text item delimiters to findText",
  "set textParts to text items of sourceText",
  "set AppleScript's text item delimiters to replacement",
  "set resultText to textParts as text",
  "set AppleScript's text item delimiters to previousDelimiters",
  "return resultText",
  "end replaceText",
  "on run argv",
  "set startDir to item 1 of argv",
  "if startDir is not \"\" then",
  "set fs to choose file with multiple selections allowed default location (POSIX file startDir)",
  "else",
  "set fs to choose file with multiple selections allowed",
  "end if",
  "set out to \"\"",
  "repeat with f in fs",
  "set filePath to POSIX path of f",
  'set filePath to my replaceText("%", "%25", filePath)',
  'set filePath to my replaceText(return, "%0D", filePath)',
  'set filePath to my replaceText(linefeed, "%0A", filePath)',
  "set out to out & filePath & linefeed",
  "end repeat",
  "return out",
  "end run",
];

function isDir(p) {
  try { return !!p && fs.statSync(p).isDirectory(); } catch { return false; }
}

function sanitizeName(name) {
  let n = String(name == null ? "" : name);
  n = n.replace(/[\u0000-\u001f\u007f]/g, "");
  n = n.split(/[\\/]/).pop() || "";
  n = n.replace(/[<>:"|?*]/g, "_").trim().replace(/^\.+/, "").replace(/[. ]+$/, "");
  if (n.length > MAX_NAME) {
    const ext = path.extname(n);
    const keep = ext && ext.length < 20 ? ext : "";
    n = n.slice(0, MAX_NAME - keep.length) + keep;
  }
  return n || "file";
}

function createFiles(options = {}) {
  const stateDir = resolveDataDir({ dataDir: options.dataDir, stateDir: options.stateDir });
  const spawnFn = options.spawn || childProcess.spawn;
  const platform = options.platform || process.platform;
  const timeoutMs = options.timeoutMs || PICK_TIMEOUT_MS;
  const uploadsDir = path.join(stateDir, "uploads");
  let busy = false;

  function buildCommand(folder) {
    const dir = isDir(folder) ? path.resolve(folder) : "";
    if (platform === "win32") {
      return { cmd: "powershell.exe", args: ["-NoProfile", "-STA", "-Command", WIN_SCRIPT], env: Object.assign({}, process.env, { FIGLINK_PICK_DIR: dir }) };
    }
    if (platform === "darwin") {
      const args = [];
      for (const l of MAC_SCRIPT) args.push("-e", l);
      args.push(dir);
      return { cmd: "osascript", args, env: process.env };
    }
    const args = ["--file-selection", "--multiple", "--separator=\n"];
    if (dir) args.push("--filename=" + dir + path.sep);
    return { cmd: "zenity", args, env: process.env };
  }

  function pickFiles({ folder } = {}) {
    if (busy) return Promise.resolve({ paths: [], error: "A file dialog is already open" });
    busy = true;
    const { cmd, args, env } = buildCommand(folder);
    return new Promise((resolve) => {
      let settled = false;
      let child;
      let stdout = "";
      let stderr = "";
      let timer = null;
      const finish = (r) => {
        if (settled) return;
        settled = true;
        busy = false;
        if (timer) clearTimeout(timer);
        resolve(r);
      };
      try {
        child = spawnFn(cmd, args, { env, windowsHide: false, stdio: ["ignore", "pipe", "pipe"] });
      } catch (e) {
        return finish({ paths: [], error: platform !== "win32" && platform !== "darwin" ? "No file dialog available" : "Could not open file dialog: " + e.message });
      }
      timer = setTimeout(() => {
        // Settle before kill: some children emit close immediately on termination.
        finish({ paths: [], error: "File dialog timed out" });
        try { child.kill(); } catch { /* already gone */ }
      }, timeoutMs);
      if (child.stdout) { child.stdout.setEncoding && child.stdout.setEncoding("utf8"); child.stdout.on("data", (d) => { stdout += d; }); }
      if (child.stderr) { child.stderr.setEncoding && child.stderr.setEncoding("utf8"); child.stderr.on("data", (d) => { stderr += d; }); }
      child.on("error", (e) => {
        const missing = e && e.code === "ENOENT";
        finish({ paths: [], error: missing && platform !== "win32" && platform !== "darwin" ? "No file dialog available" : "Could not open file dialog: " + (e && e.message) });
      });
      child.on("close", (code) => {
        const lines = stdout.split(/\r?\n/).filter((s) => s.length > 0);
        const paths = platform === "darwin"
          ? lines.map((s) => s.replace(/%25|%0D|%0A/g, (escape) => ({ "%25": "%", "%0D": "\r", "%0A": "\n" })[escape]))
          : lines.map((s) => s.trim()).filter(Boolean);
        if (code === 0 && paths.length) return finish({ paths });
        if (code === 0 || /user canceled|-128/i.test(stderr) || (platform !== "win32" && platform !== "darwin" && code === 1 && !stderr.trim())) return finish({ paths: [], cancelled: true });
        finish({ paths: [], error: "File dialog failed: " + (stderr.trim().split(/\r?\n/)[0] || "exit " + code) });
      });
    });
  }

  function saveUpload({ name, data } = {}) {
    if (typeof data !== "string" || !data) throw new Error("Missing file data");
    // Cheap size check before decoding.
    if (Math.floor((data.length * 3) / 4) > MAX_UPLOAD_BYTES + 3) throw new Error("File is larger than 25 MB");
    const buf = Buffer.from(data, "base64");
    if (buf.length > MAX_UPLOAD_BYTES) throw new Error("File is larger than 25 MB");
    const clean = sanitizeName(name);
    const dir = path.join(uploadsDir, crypto.randomBytes(8).toString("hex"));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, clean);
    fs.writeFileSync(file, buf);
    return { path: path.resolve(file), name: clean, size: buf.length };
  }

  function cleanOldUploads(maxAgeDays = 7) {
    const cutoff = Date.now() - maxAgeDays * 86400000;
    let removed = 0;
    let entries = [];
    try { entries = fs.readdirSync(uploadsDir); } catch { return 0; }
    for (const e of entries) {
      const p = path.join(uploadsDir, e);
      try {
        if (fs.statSync(p).mtimeMs < cutoff) { fs.rmSync(p, { recursive: true, force: true }); removed++; }
      } catch { /* skip */ }
    }
    return removed;
  }

  return { pickFiles, saveUpload, cleanOldUploads, uploadsDir };
}

const defaults = createFiles();

module.exports = {
  createFiles,
  sanitizeName,
  MAX_UPLOAD_BYTES,
  pickFiles: defaults.pickFiles,
  saveUpload: defaults.saveUpload,
  cleanOldUploads: defaults.cleanOldUploads,
};
