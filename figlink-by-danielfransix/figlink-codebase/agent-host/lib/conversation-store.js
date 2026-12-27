"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { ensureDataDir, assertRegularFile } = require("./data-root");

const SCHEMA_VERSION = 1;
const DATABASE_FILENAME = "conversations.sqlite";
function json(value) {
  const text = JSON.stringify(value);
  if (text === undefined) throw new Error("A persisted value must be JSON serializable");
  return text;
}
function validId(value, name = "ID") {
  if (typeof value !== "string" || !value || value.length > 200 || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)) throw new Error(`Invalid ${name}`);
  return value;
}

// A directory may be shared by multiple checkouts/processes. Refuse uncertain
// ownership; only a same-host PID proven absent may have its lock reclaimed.
function acquireDataLock(dataDir) {
  dataDir = path.resolve(dataDir);
  const file = path.join(dataDir, "writer.lock");
  const owner = { pid: process.pid, hostname: os.hostname(), token: crypto.randomUUID(), createdAt: new Date().toISOString() };
  function acquire() {
    const fd = fs.openSync(file, "wx", 0o600);
    try { fs.writeFileSync(fd, json(owner)); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
  }
  try { acquire(); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    const reclaim = path.join(dataDir, "writer-lock-recovery");
    try { fs.mkdirSync(reclaim, { mode: 0o700 }); }
    catch { throw new Error(`FigLink writer lock needs recovery at ${file}. Close other hosts before inspecting it.`); }
    try {
      let previous;
      try { assertRegularFile(file); previous = JSON.parse(fs.readFileSync(file, "utf8")); }
      catch { throw new Error(`FigLink writer lock is unreadable: ${file}. It was not removed.`); }
      if (previous.hostname !== os.hostname() || !Number.isSafeInteger(previous.pid) || previous.pid < 1) throw new Error(`Cannot establish that FigLink writer lock is stale: ${file}`);
      let dead = false;
      try { process.kill(previous.pid, 0); }
      catch (probe) { if (probe.code === "ESRCH") dead = true; }
      if (!dead) throw new Error(`Another FigLink host owns this data directory (PID ${previous.pid}). Stop it before starting another host.`);
      fs.unlinkSync(file);
      acquire();
    } finally { fs.rmdirSync(reclaim); }
  }
  let released = false;
  return () => {
    if (released) return;
    const current = JSON.parse(fs.readFileSync(file, "utf8"));
    if (current.token !== owner.token) throw new Error("FigLink writer lock ownership changed; it was not removed");
    fs.unlinkSync(file);
    released = true;
  };
}

function createStore(options = {}) {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 13)) throw new Error("FigLink conversations require Node.js 22.13 or newer");
  const { DatabaseSync } = require("node:sqlite");
  const { redactJournal } = require("./journal-safety");
  const dataDir = ensureDataDir(options);
  for (const dir of ["attachments", "backups"]) {
    const directory = path.join(dataDir, dir);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`FigLink storage subdirectory must not be a symbolic link: ${directory}`);
  }
  const release = acquireDataLock(dataDir);
  const file = path.join(dataDir, DATABASE_FILENAME);
  let db;
  let depth = 0;
  let closed = false;
  let statements;
  try {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) assertRegularFile(file + suffix);
    db = new DatabaseSync(file);
    const version = db.prepare("PRAGMA user_version").get().user_version;
    if (version > SCHEMA_VERSION) throw new Error(`FigLink database schema ${version} is newer than supported schema ${SCHEMA_VERSION}. Use a newer FigLink version; data was not reset.`);
    if (version < 0) throw new Error("FigLink database has an invalid schema version; it was not reset");
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    if (version === 0) {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
      if (tables.length) throw new Error("FigLink database has tables but no schema version; it was not migrated or reset");
      db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE conversations (id TEXT PRIMARY KEY, folder TEXT NOT NULL, updated_at TEXT NOT NULL, record TEXT NOT NULL, last_sequence INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX conversations_folder_updated ON conversations(folder, updated_at DESC);
        CREATE TABLE events (conversation_id TEXT NOT NULL REFERENCES conversations(id), sequence INTEGER NOT NULL, event_id TEXT NOT NULL UNIQUE, event TEXT NOT NULL, PRIMARY KEY(conversation_id, sequence));
        CREATE TABLE receipts (operation_id TEXT PRIMARY KEY, result TEXT NOT NULL);
        PRAGMA user_version = 1;
        COMMIT;`);
    }
    statements = {
      get: db.prepare("SELECT record, last_sequence FROM conversations WHERE id = ?"),
      sequence: db.prepare("SELECT last_sequence FROM conversations WHERE id = ?"),
      list: db.prepare("SELECT record, last_sequence FROM conversations ORDER BY updated_at DESC, id"),
      listFolder: db.prepare("SELECT record, last_sequence FROM conversations WHERE folder = ? ORDER BY updated_at DESC, id"),
      insert: db.prepare("INSERT INTO conversations(id, folder, updated_at, record) VALUES (?, ?, ?, ?)"),
      save: db.prepare("UPDATE conversations SET updated_at = ?, record = ? WHERE id = ?"),
      bump: db.prepare("UPDATE conversations SET last_sequence = last_sequence + 1 WHERE id = ?"),
      append: db.prepare("INSERT INTO events(conversation_id, sequence, event_id, event) VALUES (?, ?, ?, ?)"),
      events: db.prepare("SELECT event FROM events WHERE conversation_id = ? AND sequence > ? AND sequence <= ? ORDER BY sequence LIMIT ?"),
      receipt: db.prepare("SELECT result FROM receipts WHERE operation_id = ?"),
      putReceipt: db.prepare("INSERT INTO receipts(operation_id, result) VALUES (?, ?)"),
    };
  } catch (error) {
    if (db) try { db.close(); } catch {}
    release();
    throw error;
  }
  function assertOpen() { if (closed) throw new Error("FigLink conversation store is closed"); }
  function transaction(fn) {
    assertOpen();
    const nested = depth > 0;
    const savepoint = `figlink_${depth}`;
    db.exec(nested ? `SAVEPOINT ${savepoint}` : "BEGIN IMMEDIATE");
    depth++;
    try {
      const result = fn();
      if (result && typeof result.then === "function") throw new Error("Conversation store transactions must be synchronous");
      db.exec(nested ? `RELEASE SAVEPOINT ${savepoint}` : "COMMIT");
      return result;
    } catch (error) {
      try { db.exec(nested ? `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}` : "ROLLBACK"); } catch {}
      throw error;
    } finally { depth--; }
  }
  function fromRow(row) { return row ? { ...JSON.parse(row.record), lastSequence: row.last_sequence } : null; }
  function get(conversationId) { assertOpen(); return fromRow(statements.get.get(validId(conversationId))); }
  function list(folder) { assertOpen(); return (folder === undefined ? statements.list.all() : statements.listFolder.all(folder)).map(fromRow); }
  function createConversation(input) {
    return transaction(() => {
      const conversationId = validId(input.id || crypto.randomUUID());
      if (input.mode !== "managed" && input.mode !== "native") throw new Error("Conversation mode must be managed or native");
      if (typeof input.folder !== "string" || !input.folder) throw new Error("Conversation folder is required");
      if (!["claude", "codex", "antigravity", "fake"].includes(input.agent)) throw new Error("Invalid conversation agent");
      if (typeof input.model !== "string") throw new Error("Conversation model must be a string");
      const now = new Date().toISOString();
      const bindingId = crypto.randomUUID();
      const record = { schemaVersion: 1, id: conversationId, mode: input.mode, folder: input.folder, agent: input.agent, model: input.model, options: input.options || {}, sessionId: input.sessionId || null, revision: 0, activeBindingId: bindingId, bindings: [{ id: bindingId, agent: input.agent, model: input.model, nativeSessionId: input.sessionId || null, deliveredThrough: 0, generation: 1 }], queue: [], status: "active", createdAt: now, updatedAt: now };
      statements.insert.run(conversationId, record.folder, now, json(record));
      return get(conversationId);
    });
  }
  function save(record) {
    return transaction(() => {
      const previous = get(record.id);
      if (!previous) throw new Error("Conversation not found");
      if (record.mode !== previous.mode || record.folder !== previous.folder) throw new Error("Conversation mode and folder cannot change");
      if (!Number.isSafeInteger(record.revision) || record.revision < previous.revision) throw new Error("Conversation revision cannot move backwards");
      if (record.mode === "native" && (record.agent !== previous.agent || record.model !== previous.model)) throw new Error("Native agent and model cannot change; create a new conversation");
      if (record.schemaVersion !== 1) throw new Error("Unsupported conversation record schema");
      if (!Array.isArray(record.bindings) || !record.bindings.length || !record.bindings.some((item) => item.id === record.activeBindingId)) throw new Error("Conversation needs an active session binding");
      const bindingIds = new Set();
      for (const item of record.bindings) {
        validId(item.id, "binding ID");
        if (bindingIds.has(item.id)) throw new Error("Duplicate conversation binding ID");
        bindingIds.add(item.id);
      }
      if (record.mode === "native" && (record.activeBindingId !== previous.activeBindingId || record.bindings.length !== 1 || record.bindings.some((item) => item.agent !== previous.agent || item.model !== previous.model))) throw new Error("Native session bindings cannot change agent or model; create a new conversation");
      if (record.mode === "native" && record.options?.model !== undefined && record.options.model !== record.model) throw new Error("Native model options must match the fixed model");
      const next = { ...record, schemaVersion: 1, createdAt: previous.createdAt, updatedAt: new Date().toISOString() };
      delete next.lastSequence;
      statements.save.run(next.updatedAt, json(next), record.id);
      return get(record.id);
    });
  }
  function append(conversationId, type, payload, metadata = {}) {
    return transaction(() => {
      const counter = statements.sequence.get(validId(conversationId));
      if (!counter) throw new Error("Conversation not found");
      if (typeof type !== "string" || !type) throw new Error("Event type is required");
      if (/^(thinking|reasoning)([._-]|$)/i.test(type) || (payload && /^(thinking|reasoning)$/i.test(payload.type || ""))) throw new Error("Hidden model reasoning must not be journaled");
      const sequence = counter.last_sequence + 1;
      const event = { schemaVersion: 1, eventId: crypto.randomUUID(), conversationId, sequence, type, timestamp: new Date().toISOString(), payload: redactJournal(payload) };
      // Forks retain when their source evidence happened without falsifying
      // the new conversation's append/audit timestamp.
      if (metadata.sourceTimestamp !== undefined) {
        const timestamp = metadata.sourceTimestamp;
        if (typeof timestamp !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp) || !Number.isFinite(Date.parse(timestamp))) {
          throw new Error("Invalid source timestamp");
        }
        event.sourceTimestamp = timestamp;
      }
      if (metadata.bindingId !== undefined) event.bindingId = validId(metadata.bindingId, "binding ID");
      if (metadata.operationId !== undefined) event.operationId = validId(metadata.operationId, "operation ID");
      statements.bump.run(conversationId);
      statements.append.run(conversationId, sequence, event.eventId, json(event));
      return sequence;
    });
  }
  function events(conversationId, query = {}) {
    assertOpen();
    const after = query.after ?? 0;
    const through = query.through ?? Number.MAX_SAFE_INTEGER;
    const limit = query.limit ?? 1000;
    if (![after, through, limit].every(Number.isSafeInteger) || after < 0 || through < 0 || limit < 1 || limit > 10000) throw new Error("Invalid event range (limit must be 1–10000)");
    return statements.events.all(validId(conversationId), after, through, limit).map((row) => JSON.parse(row.event));
  }
  function receipt(operationId) { assertOpen(); const row = statements.receipt.get(validId(operationId, "operation ID")); return row ? JSON.parse(row.result) : null; }
  function putReceipt(operationId, result) {
    return transaction(() => {
      if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Operation receipt must be an object");
      const encoded = json(result);
      const previous = statements.receipt.get(validId(operationId, "operation ID"));
      if (previous) {
        if (previous.result !== encoded) throw new Error("Operation receipt already exists with a different result");
        return JSON.parse(previous.result);
      }
      statements.putReceipt.run(operationId, encoded);
      return JSON.parse(encoded);
    });
  }
  function exportTo(destination) {
    assertOpen();
    if (depth) throw new Error("Finish the active transaction before exporting");
    if (typeof destination !== "string" || !destination.trim()) throw new Error("Export destination is required");
    const requested = path.resolve(destination);
    const target = path.join(fs.realpathSync(path.dirname(requested)), path.basename(requested));
    const relation = path.relative(dataDir, target);
    if (!relation || (!relation.startsWith(".." + path.sep) && relation !== ".." && !path.isAbsolute(relation))) throw new Error("Choose an export destination outside the active data directory");
    try { fs.lstatSync(target); throw new Error("Export destination already exists; it was not overwritten"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    // VACUUM INTO produces one consistent standalone DB; copying the WAL file is unsafe.
    db.prepare("VACUUM INTO ?").run(target);
    const fd = fs.openSync(target, "r+");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    return target;
  }
  function close() {
    if (closed) return;
    if (depth) throw new Error("Cannot close the store inside a transaction");
    db.close();
    closed = true;
    release();
  }
  return { dataDir, file, createConversation, get, list, save, append, events, receipt, putReceipt, transaction, close, exportTo };
}
module.exports = { createStore, acquireDataLock, SCHEMA_VERSION, DATABASE_FILENAME };
