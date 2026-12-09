"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ensureDataDir, assertRegularFile } = require("./data-root");

const MAX_FOLDERS = 30;

function readConfig(file) {
  assertRegularFile(file);
  let text;
  try { text = fs.readFileSync(file, "utf8"); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  let data;
  try { data = JSON.parse(text); }
  catch { throw new Error(`FigLink configuration is not valid JSON: ${file}. Restore a backup; it has not been reset.`); }
  if (!data || typeof data !== "object" || Array.isArray(data) || typeof data.token !== "string" || data.token.length < 16 || !Array.isArray(data.folders) || data.folders.some((p) => typeof p !== "string")) throw new Error(`FigLink configuration is invalid: ${file}. It has not been reset.`);
  return data;
}

function atomicWrite(file, data, createOnly = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = file + ".tmp-" + crypto.randomUUID();
  let fd;
  try {
    fd = fs.openSync(temporary, "wx", 0o600);
    fs.writeFileSync(fd, JSON.stringify(data, null, 2) + "\n");
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    if (createOnly) fs.linkSync(temporary, file);
    else { assertRegularFile(file); fs.renameSync(temporary, file); }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}

function load(input) {
  const options = typeof input === "string" ? { stateDir: input } : (input || {});
  const dataDir = ensureDataDir(options);
  const file = path.join(dataDir, "config.json");
  let data = readConfig(file);
  if (!data) {
    const legacyFile = path.resolve(__dirname, "..", ".state", "config.json");
    const legacy = options.stateDir === undefined && legacyFile !== file ? readConfig(legacyFile) : null;
    const proposed = legacy || { token: crypto.randomBytes(24).toString("hex"), folders: [] };
    try { atomicWrite(file, proposed, true); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    data = readConfig(file);
    if (!data) throw new Error("FigLink configuration disappeared during startup; retry after checking storage access");
  }

  return {
    file,
    dataDir,
    get token() { return data.token; },
    get folders() { return data.folders.slice(); },
    rememberFolder(p) {
      if (typeof p !== "string" || !p) throw new Error("Folder must be a non-empty path");
      // Never overwrite a newer pairing token or damaged configuration with an
      // old in-memory copy. The normal host holds the single-writer data lock.
      const current = readConfig(file);
      if (!current) throw new Error("FigLink configuration disappeared; restore it before saving folders");
      const next = { ...current, folders: [p].concat(current.folders.filter((f) => f !== p)).slice(0, MAX_FOLDERS) };
      atomicWrite(file, next);
      data = next;
    },
  };
}
module.exports = { load, MAX_FOLDERS };
