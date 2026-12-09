"use strict";
// Offline conversation export/restore. This module never starts a host, an agent,
// or a provider session. Stop the host before invoking either CLI operation.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createStore, acquireDataLock, SCHEMA_VERSION, DATABASE_FILENAME } = require("./lib/conversation-store");
const { resolveDataDir } = require("./lib/data-root");

const FORMAT = "figlink-conversations";
const FORMAT_VERSION = 1;
const MANIFEST_FILENAME = "manifest.json";
const ARTIFACT_ROOTS = ["attachments", "handoffs"];
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;

function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
}

function exists(file) {
  try { fs.lstatSync(file); return true; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

function noSymlinks(file) {
  let absolute = path.resolve(file);
  // macOS itself aliases /tmp, /var and /etc into /private. Canonicalize only
  // those exact system aliases; arbitrary user links/junctions remain refused.
  if (process.platform === "darwin") {
    const match = absolute.match(/^\/(tmp|var|etc)(?:\/|$)/);
    if (match) {
      const alias = "/" + match[1];
      if (exists(alias) && fs.lstatSync(alias).isSymbolicLink()) {
        const expected = "/private/" + match[1];
        if (fs.realpathSync(alias) !== expected) throw new Error("Unexpected filesystem alias for conversation data.");
        absolute = expected + absolute.slice(alias.length);
      }
    }
  }
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (!exists(current)) break;
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error("Symbolic links and junctions are not supported for conversation data.");
  }
  return absolute;
}

function dedicatedDirectory(directory) {
  const selected = path.resolve(directory);
  if (exists(selected) && fs.lstatSync(selected).isSymbolicLink()) throw new Error("The selected data/export directory must not itself be a symbolic link.");
  const resolved = noSymlinks(directory);
  if (resolved === path.parse(resolved).root) throw new Error("Use a dedicated data directory, not a filesystem root.");
  return resolved;
}

function relativeParts(relative) {
  if (typeof relative !== "string" || !relative || relative.includes("\\") || relative.includes(":")) throw new Error("Export contains an unsafe relative file path.");
  const parts = relative.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || /[\x00-\x1f]/.test(part) || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error("Export contains an unsafe relative file path.");
  }
  return parts;
}

function permittedFile(relative) {
  const parts = relativeParts(relative);
  if (relative !== DATABASE_FILENAME && !(parts.length > 1 && ARTIFACT_ROOTS.includes(parts[0]))) {
    throw new Error("Only the conversation database and managed attachments/handoffs can be restored.");
  }
  return parts;
}

function localFile(root, relative) {
  const file = path.join(root, ...relativeParts(relative));
  if (!inside(root, file) || file === root) throw new Error("Export path leaves its directory.");
  return noSymlinks(file);
}

function regularFile(file) {
  noSymlinks(file);
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw new Error("Conversation exports can contain regular files only.");
  return stat;
}

function digestFile(file, destination) {
  const before = regularFile(file);
  const readFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const source = fs.openSync(file, readFlags);
  let output;
  try {
    if (destination) {
      noSymlinks(path.dirname(destination));
      output = fs.openSync(destination, "wx", 0o600);
    }
    const hash = crypto.createHash("sha256");
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let size = 0;
    for (;;) {
      const bytes = fs.readSync(source, buffer, 0, buffer.length, null);
      if (!bytes) break;
      hash.update(buffer.subarray(0, bytes));
      if (output !== undefined) {
        let written = 0;
        while (written < bytes) {
          const count = fs.writeSync(output, buffer, written, bytes - written);
          if (count < 1) throw new Error("The export file could not be written completely.");
          written += count;
        }
      }
      size += bytes;
    }
    const after = fs.fstatSync(source);
    if (before.size !== size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error("A conversation export file changed during the operation. Try again with the host stopped.");
    if (output !== undefined) fs.fsyncSync(output);
    return { size, sha256: hash.digest("hex") };
  } finally {
    if (output !== undefined) fs.closeSync(output);
    fs.closeSync(source);
  }
}

function collectFiles(root, relative = "") {
  const directory = relative ? localFile(root, relative) : noSymlinks(root);
  if (!fs.lstatSync(directory).isDirectory()) throw new Error("Expected a conversation export directory.");
  const files = [];
  for (const name of fs.readdirSync(directory).sort()) {
    relativeParts(name);
    const childRelative = relative ? relative + "/" + name : name;
    const file = localFile(root, childRelative);
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) throw new Error("Symbolic links are not supported in conversation exports.");
    if (stat.isDirectory()) {
      if (!ARTIFACT_ROOTS.includes(childRelative.split("/")[0])) throw new Error("Unexpected directory in conversation export.");
      files.push(...collectFiles(root, childRelative));
    } else if (stat.isFile()) files.push(childRelative);
    else throw new Error("Conversation exports can contain regular files only.");
  }
  return files;
}

function parseJson(text, label) {
  try { return JSON.parse(text); }
  catch { throw new Error("Invalid JSON in " + label + ". No conversation content was printed."); }
}

function databaseConnection(file, readOnly) {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 13)) throw new Error("Conversation export/restore requires Node.js 22.13 or newer.");
  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(file, { readOnly });
  try { database.exec("PRAGMA trusted_schema = OFF; PRAGMA foreign_keys = ON;"); }
  catch (error) { database.close(); throw error; }
  return database;
}

function inspectDatabase(file) {
  const database = databaseConnection(file, true);
  try {
    if (database.prepare("PRAGMA user_version").get().user_version !== SCHEMA_VERSION) throw new Error("The exported database schema is not supported by this FigLink version.");
    const objects = database.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all();
    const tables = objects.filter((object) => object.type === "table").map((object) => object.name).sort();
    if (tables.join(",") !== "conversations,events,receipts" || objects.some((object) => !["table", "index"].includes(object.type))) throw new Error("The exported database does not have the expected conversation schema.");
    const integrity = database.prepare("PRAGMA integrity_check").all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") throw new Error("The exported database is damaged. The local data was not replaced.");
    if (database.prepare("PRAGMA foreign_key_check").get()) throw new Error("The exported database has invalid conversation references.");
    for (const row of database.prepare("SELECT id, folder, record, last_sequence FROM conversations").iterate()) {
      const record = parseJson(row.record, "conversation metadata");
      if (!record || typeof record !== "object" || Array.isArray(record) || record.id !== row.id || !["managed", "native"].includes(record.mode) || !Array.isArray(record.bindings) || record.bindings.some((binding) => !binding || typeof binding !== "object" || Array.isArray(binding))) throw new Error("The exported conversation metadata is unsupported.");
    }
    for (const row of database.prepare("SELECT event FROM events").iterate()) parseJson(row.event, "conversation events");
    for (const row of database.prepare("SELECT result FROM receipts").iterate()) parseJson(row.result, "operation receipts");
  } finally { database.close(); }
}

function exportData(destination, options = {}) {
  const dataDir = dedicatedDirectory(resolveDataDir(options));
  const target = dedicatedDirectory(destination);
  if (inside(dataDir, target)) throw new Error("Export into a new directory outside the local conversation data directory.");
  regularFile(path.join(dataDir, DATABASE_FILENAME));
  noSymlinks(path.join(dataDir, "writer.lock"));
  noSymlinks(path.join(dataDir, "writer-lock-recovery"));
  // Acquiring the same writer lock as the host makes 'stop the host' enforceable.
  const store = createStore({ dataDir });
  let created = false;
  try {
    noSymlinks(path.dirname(target));
    fs.mkdirSync(target, { mode: 0o700 }); // exclusive; never reuse an export
    created = true;
    store.exportTo(path.join(target, DATABASE_FILENAME));
    inspectDatabase(path.join(target, DATABASE_FILENAME));
    const files = [{ path: DATABASE_FILENAME, ...digestFile(path.join(target, DATABASE_FILENAME)) }];
    for (const name of ARTIFACT_ROOTS) {
      const destinationRoot = path.join(target, name);
      fs.mkdirSync(destinationRoot, { mode: 0o700 });
      const sourceRoot = path.join(dataDir, name);
      if (!exists(sourceRoot)) continue;
      for (const relative of collectFiles(dataDir, name)) {
        const file = localFile(dataDir, relative);
        const to = localFile(target, relative);
        fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
        files.push({ path: relative, ...digestFile(file, to) });
      }
    }
    const manifest = {
      format: FORMAT,
      formatVersion: FORMAT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      sourceDataDir: dataDir,
      database: DATABASE_FILENAME,
      coverage: {
        canonicalConversationHistory: true,
        managedArtifacts: ARTIFACT_ROOTS,
        providerNativeSessionFiles: false,
        pairingAndConfiguration: false,
        workspacePaths: "Preserved. Verify or relocate each workspace explicitly on another machine.",
      },
      files: files.sort((left, right) => left.path.localeCompare(right.path)),
    };
    const text = JSON.stringify(manifest, null, 2) + "\n";
    if (Buffer.byteLength(text) > MAX_MANIFEST_BYTES) throw new Error("The export manifest exceeds the supported size. The copied files were kept.");
    const fd = fs.openSync(path.join(target, MANIFEST_FILENAME), "wx", 0o600);
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    return { directory: target, files: files.length, schemaVersion: SCHEMA_VERSION, providerNativeSessionFiles: false };
  } catch (error) {
    if (created) error.message += " The unfinished export directory was kept; choose a new directory when retrying.";
    throw error;
  } finally { store.close(); }
}

function validateExport(directory) {
  const source = dedicatedDirectory(directory);
  if (!fs.lstatSync(source).isDirectory()) throw new Error("Restore source must be an export directory.");
  const manifestFile = localFile(source, MANIFEST_FILENAME);
  if (regularFile(manifestFile).size > MAX_MANIFEST_BYTES) throw new Error("Export manifest exceeds the supported size.");
  const manifest = parseJson(fs.readFileSync(manifestFile, "utf8"), "export manifest");
  if (!manifest || manifest.format !== FORMAT || manifest.formatVersion !== FORMAT_VERSION || manifest.schemaVersion !== SCHEMA_VERSION || manifest.database !== DATABASE_FILENAME || !Array.isArray(manifest.files)) throw new Error("This export format or schema version is not supported.");
  const sourcePath = sourcePathApi(manifest.sourceDataDir);
  if (sourcePath.normalize(manifest.sourceDataDir) === sourcePath.parse(manifest.sourceDataDir).root) throw new Error("Export source must be a dedicated conversation directory.");
  const names = new Set();
  const folded = new Set();
  for (const file of manifest.files) {
    if (!file || typeof file !== "object") throw new Error("Invalid export file entry.");
    permittedFile(file.path);
    if (!/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size < 0 || names.has(file.path) || folded.has(file.path.toLowerCase())) throw new Error("Invalid or duplicate export file entry.");
    names.add(file.path); folded.add(file.path.toLowerCase());
  }
  if (!names.has(DATABASE_FILENAME)) throw new Error("The export has no conversation database.");
  const found = collectFiles(source);
  if (found.length !== names.size + 1 || found.some((file) => file !== MANIFEST_FILENAME && !names.has(file))) throw new Error("The export contains missing or unexpected files.");
  for (const file of manifest.files) {
    const actual = digestFile(localFile(source, file.path));
    if (actual.size !== file.size || actual.sha256 !== file.sha256) throw new Error("An export file failed checksum verification. The local data was not replaced.");
  }
  inspectDatabase(localFile(source, DATABASE_FILENAME));
  return { source, manifest };
}

function sourcePathApi(sourceRoot) {
  if (typeof sourceRoot !== "string") throw new Error("Export has no valid source data directory.");
  if (/^[a-z]:[\\/]/i.test(sourceRoot) || /^\\\\[^\\]+\\[^\\]+/.test(sourceRoot)) return path.win32;
  if (path.posix.isAbsolute(sourceRoot)) return path.posix;
  throw new Error("Export has no valid source data directory.");
}

function remapPaths(value, sourceRoot, destinationRoot, key = "", sourcePath = sourcePathApi(sourceRoot)) {
  // Workspace paths remain a deliberate user choice; only data-backed artifact
  // strings are relocated, never a substring inside a message or command.
  if (["folder", "cwd", "workspacePath"].includes(key)) return value;
  if (typeof value === "string" && sourcePath.isAbsolute(value)) {
    const relative = sourcePath.relative(sourceRoot, value);
    if (relative === "" || (!sourcePath.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + sourcePath.sep))) {
      return path.join(destinationRoot, ...relative.split(/[\\/]/).filter(Boolean));
    }
  }
  if (Array.isArray(value)) return value.map((item) => remapPaths(item, sourceRoot, destinationRoot, "", sourcePath));
  if (value && typeof value === "object") {
    const mapped = Object.create(null);
    for (const [name, item] of Object.entries(value)) mapped[name] = remapPaths(item, sourceRoot, destinationRoot, name, sourcePath);
    return mapped;
  }
  return value;
}

function restoreBindings(record, restoredAt) {
  const prior = record.restoreMetadata && typeof record.restoreMetadata === "object" ? record.restoreMetadata : {};
  const nativeSessionIds = new Set(Array.isArray(prior.nativeSessionIds) ? prior.nativeSessionIds.filter((id) => typeof id === "string") : []);
  if (typeof record.sessionId === "string" && record.sessionId) nativeSessionIds.add(record.sessionId);
  record.sessionId = null;
  if (record.operationResults) clearSessionIds(record.operationResults);
  for (const binding of record.bindings) {
    if (!binding || typeof binding !== "object") throw new Error("The exported conversation has invalid binding metadata.");
    if (typeof binding.nativeSessionId === "string" && binding.nativeSessionId) nativeSessionIds.add(binding.nativeSessionId);
    binding.nativeSessionId = null;
    binding.deliveredThrough = 0;
    binding.continuity = "unknown";
    if (record.mode === "managed") binding.needsContext = true;
    delete binding.resolvedModel;
  }
  record.restoreMetadata = { ...prior, restoredAt, nativeSessionIds: [...nativeSessionIds], providerHistoryIncluded: false };
  if (record.mode === "native") {
    record.nativeHistoryUnavailable = true;
    record.recoveryRequired = true;
    record.recoveryMessage = "Provider-native session files are not included in this export. Start a fresh chat, or import and verify the matching provider history before resuming.";
  } else if (record.inFlight || record.pendingSwitch || (Array.isArray(record.queue) && record.queue.length)) {
    record.recoveryRequired = true;
    record.recoveryMessage = "This restored conversation contains unfinished work. Review it before choosing how to continue; it was not replayed automatically.";
  }
  return record;
}

function clearSessionIds(value) {
  if (Array.isArray(value)) { for (const item of value) clearSessionIds(item); }
  else if (value && typeof value === "object") {
    for (const [name, item] of Object.entries(value)) {
      if (name === "sessionId" || name === "nativeSessionId") value[name] = null;
      else clearSessionIds(item);
    }
  }
}

function rebaseDatabase(file, sourceRoot, dataDir) {
  const database = databaseConnection(file, false);
  const restoredAt = new Date().toISOString();
  let managed = 0;
  let native = 0;
  try {
    database.exec("PRAGMA journal_mode = DELETE; BEGIN IMMEDIATE;");
    const saveRecord = database.prepare("UPDATE conversations SET record = ? WHERE id = ?");
    const saveEvent = database.prepare("UPDATE events SET event = ? WHERE conversation_id = ? AND sequence = ?");
    const saveReceipt = database.prepare("UPDATE receipts SET result = ? WHERE operation_id = ?");
    for (const row of database.prepare("SELECT id, record FROM conversations").iterate()) {
      const record = restoreBindings(remapPaths(parseJson(row.record, "conversation metadata"), sourceRoot, dataDir), restoredAt);
      if (record.mode === "managed") managed++; else native++;
      saveRecord.run(JSON.stringify(record), row.id);
    }
    for (const row of database.prepare("SELECT conversation_id, sequence, event FROM events").iterate()) {
      saveEvent.run(JSON.stringify(remapPaths(parseJson(row.event, "conversation events"), sourceRoot, dataDir)), row.conversation_id, row.sequence);
    }
    for (const row of database.prepare("SELECT operation_id, result FROM receipts").iterate()) {
      const result = remapPaths(parseJson(row.result, "operation receipts"), sourceRoot, dataDir);
      // Keep the idempotency fingerprint/result, but no exported receipt may
      // advertise an absent provider session as a currently usable session.
      if (result && result.response) clearSessionIds(result.response);
      saveReceipt.run(JSON.stringify(result), row.operation_id);
    }
    database.exec("COMMIT;");
  } catch (error) {
    try { database.exec("ROLLBACK;"); } catch {}
    throw error;
  } finally { database.close(); }
  const fd = fs.openSync(file, "r+");
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return { managed, native };
}

function assertEmptyTarget(dataDir) {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const file = path.join(dataDir, DATABASE_FILENAME + suffix);
    noSymlinks(file);
    if (exists(file)) throw new Error("Restore requires empty conversation data. Keep the existing data and choose a different FIGLINK_DATA_DIR.");
  }
  for (const name of [...ARTIFACT_ROOTS, "backups"]) {
    const directory = noSymlinks(path.join(dataDir, name));
    if (exists(directory) && (!fs.lstatSync(directory).isDirectory() || fs.readdirSync(directory).length)) throw new Error("Restore requires empty attachment, handoff and backup directories. Existing files were kept.");
  }
}

function restoreData(directory, options = {}) {
  // Verify every export file before creating or locking anything in local data.
  const { source, manifest } = validateExport(directory);
  const dataDir = dedicatedDirectory(resolveDataDir(options));
  if (inside(dataDir, source) || inside(source, dataDir)) throw new Error("Restore source and local conversation data directories must be separate.");
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  noSymlinks(path.join(dataDir, "writer.lock"));
  noSymlinks(path.join(dataDir, "writer-lock-recovery"));
  const release = acquireDataLock(dataDir);
  let stage;
  let committed = false;
  try {
    assertEmptyTarget(dataDir);
    // Keep unfinished private copies inside the ignored local data root, on
    // the same filesystem as the eventual database publication.
    const parent = noSymlinks(dataDir);
    stage = fs.mkdtempSync(path.join(parent, ".restore-"));
    for (const root of ARTIFACT_ROOTS) fs.mkdirSync(path.join(stage, root), { mode: 0o700 });
    for (const file of manifest.files) {
      const target = localFile(stage, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      const copied = digestFile(localFile(source, file.path), target);
      if (copied.size !== file.size || copied.sha256 !== file.sha256) throw new Error("Export changed while being copied. It was not installed.");
    }
    const conversations = rebaseDatabase(path.join(stage, DATABASE_FILENAME), manifest.sourceDataDir, dataDir);
    assertEmptyTarget(dataDir);
    for (const root of ARTIFACT_ROOTS) fs.mkdirSync(path.join(dataDir, root), { recursive: true, mode: 0o700 });
    // Hard links within the target filesystem publish complete files exclusively.
    // The database is last: no existing file can be overwritten by rename/copy.
    for (const file of manifest.files.filter((entry) => entry.path !== DATABASE_FILENAME)) {
      const target = localFile(dataDir, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      noSymlinks(path.dirname(target));
      fs.linkSync(localFile(stage, file.path), target);
    }
    fs.linkSync(path.join(stage, DATABASE_FILENAME), path.join(dataDir, DATABASE_FILENAME));
    committed = true;
    let stagingDirectory = null;
    try {
      const resolvedStage = noSymlinks(stage);
      if (path.dirname(resolvedStage) !== parent || !path.basename(resolvedStage).startsWith(".restore-")) throw new Error("Unsafe staging path");
      fs.rmSync(resolvedStage, { recursive: true }); // only this operation's own staging copy
    } catch { stagingDirectory = stage; }
    return { dataDir, files: manifest.files.length, conversations, providerNativeSessionFiles: false, workspacePaths: "preserved", ...(stagingDirectory ? { stagingDirectory } : {}) };
  } catch (error) {
    error.message += committed ? " Conversation data was installed; the export was kept." : " The export and prior files were kept. Partial new files or a staging copy may remain; inspect them before retrying.";
    throw error;
  } finally { release(); }
}

function runCli(args = process.argv.slice(2)) {
  if (args.length !== 2 || !["export", "restore"].includes(args[0])) throw new Error("Usage: node agent-host/data.js export <new external directory> | restore <export directory>. Stop the host first. FIGLINK_DATA_DIR selects the local data directory.");
  // Match the normal launcher data-root choice, without generating or copying
  // pairing credentials. loadEnv does not authenticate or start a host.
  require("../lib/figma-token").loadEnv();
  const result = args[0] === "export" ? exportData(args[1]) : restoreData(args[1]);
  process.stdout.write(JSON.stringify({ operation: args[0], ...result }, null, 2) + "\n");
  return result;
}

if (require.main === module) {
  try { runCli(); }
  catch (error) { process.stderr.write("FigLink data: " + error.message + "\n"); process.exitCode = 1; }
}

module.exports = { exportData, restoreData, validateExport, remapPaths, runCli, FORMAT, FORMAT_VERSION };
