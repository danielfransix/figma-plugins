"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
// Resolve symlinks and Windows 8.3 names so path assertions match what the OS reports (/private/var, RUNNER~1).
const TMP = fs.realpathSync.native(os.tmpdir());
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { createRequire } = require("node:module");
const { DatabaseSync } = require("node:sqlite");
const { createStore, acquireDataLock, DATABASE_FILENAME } = require("../lib/conversation-store");
const { resolveDataDir, INSTALL_ROOT } = require("../lib/data-root");
const config = require("../lib/config");
const { persistAttachments, validateAttachmentBatch, MAX_BYTES } = require("../lib/conversation-artifacts");
const cleanups = new Map();

function temporary(t) {
  const root = fs.mkdtempSync(path.join(TMP, "figlink-storage-test-"));
  const initialCwd = process.cwd();
  cleanups.set(root, []);
  t.after(() => {
    for (const cleanup of cleanups.get(root).reverse()) cleanup();
    cleanups.delete(root);
    const actual = path.resolve(root);
    assert.equal(path.dirname(actual), path.resolve(TMP));
    assert.ok(path.basename(actual).startsWith("figlink-storage-test-"));
    const relative = path.relative(actual, process.cwd());
    if (!relative || (!relative.startsWith(".." + path.sep) && !path.isAbsolute(relative))) process.chdir(initialCwd);
    fs.rmSync(actual, { recursive: true, force: true });
  });
  return root;
}
function storeAt(t, root) {
  const store = createStore({ dataDir: path.join(root, "data") });
  cleanups.get(root).push(() => store.close());
  return store;
}
function conversation(store, mode = "managed") {
  return store.createConversation({ id: "conversation-1", mode, folder: "workspace", agent: "claude", model: "sonnet", options: { model: "sonnet" } });
}
function fixtureConfig(root) {
  const file = path.resolve(__dirname, "../lib/config.js");
  const context = { module: { exports: {} }, require: createRequire(file), __dirname: path.join(root, "agent-host", "lib") };
  vm.runInNewContext(fs.readFileSync(file, "utf8"), context, { filename: file });
  return context.module.exports;
}

test("data root precedence and relative overrides do not depend on working directory", (t) => {
  const root = temporary(t);
  const previous = process.env.FIGLINK_DATA_DIR;
  const cwd = process.cwd();
  t.after(() => { process.chdir(cwd); if (previous === undefined) delete process.env.FIGLINK_DATA_DIR; else process.env.FIGLINK_DATA_DIR = previous; });
  process.env.FIGLINK_DATA_DIR = "environment-data";
  process.chdir(root);
  assert.equal(resolveDataDir(), path.resolve(INSTALL_ROOT, "environment-data"));
  assert.equal(resolveDataDir({ stateDir: "legacy-injection" }), path.resolve(INSTALL_ROOT, "legacy-injection"));
  assert.equal(resolveDataDir({ dataDir: "explicit", stateDir: "ignored" }), path.resolve(INSTALL_ROOT, "explicit"));
  process.env.FIGLINK_DATA_DIR = "  ";
  assert.equal(resolveDataDir(), path.join(INSTALL_ROOT, ".figlink-local"));
  assert.throws(() => resolveDataDir({ dataDir: "" }), /non-empty/);
});

test("config migrates a fixture legacy token once and never overwrites newer destination config", (t) => {
  const root = temporary(t);
  const fixture = fixtureConfig(root);
  const legacyFile = path.join(root, "agent-host", ".state", "config.json");
  const legacy = { token: "fixture-legacy-token-at-least-16", folders: ["old-project"] };
  fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
  fs.writeFileSync(legacyFile, JSON.stringify(legacy));
  const first = fixture.load({ dataDir: path.join(root, "data") });
  assert.equal(first.token, legacy.token);
  assert.deepEqual([...first.folders], legacy.folders);
  assert.deepEqual(JSON.parse(fs.readFileSync(legacyFile, "utf8")), legacy);
  const newer = { token: "fixture-newer-token-at-least-16", folders: ["new-project"] };
  fs.writeFileSync(first.file, JSON.stringify(newer));
  assert.equal(fixture.load({ dataDir: path.join(root, "data") }).token, newer.token);
  first.rememberFolder("next-project");
  assert.equal(JSON.parse(fs.readFileSync(first.file, "utf8")).token, newer.token);
});

test("config corruption is never reset, including after a previously successful load", (t) => {
  const root = temporary(t);
  const cfg = config.load(path.join(root, "config"));
  fs.writeFileSync(cfg.file, "{broken-config");
  assert.throws(() => config.load(path.join(root, "config")), /not valid JSON/);
  assert.throws(() => cfg.rememberFolder("project"), /not valid JSON/);
  assert.equal(fs.readFileSync(cfg.file, "utf8"), "{broken-config");
});

test("corrupt fixture legacy configuration is not replaced by a new pairing token", (t) => {
  const root = temporary(t);
  const legacyFile = path.join(root, "agent-host", ".state", "config.json");
  fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
  fs.writeFileSync(legacyFile, "{broken legacy");
  const destination = path.join(root, "data");
  assert.throws(() => fixtureConfig(root).load({ dataDir: destination }), /not valid JSON/);
  assert.equal(fs.existsSync(path.join(destination, "config.json")), false);
  assert.equal(fs.readFileSync(legacyFile, "utf8"), "{broken legacy");
});

test("nested transactions roll back events, snapshots, receipts and sequence atomically", (t) => {
  const store = storeAt(t, temporary(t));
  conversation(store);
  assert.throws(() => store.transaction(() => {
    store.append("conversation-1", "user.message", { text: "not committed" });
    store.putReceipt("operation-1", { accepted: true });
    const value = store.get("conversation-1"); value.revision = 1; store.save(value);
    throw new Error("rollback");
  }), /rollback/);
  assert.equal(store.get("conversation-1").revision, 0);
  assert.equal(store.get("conversation-1").lastSequence, 0);
  assert.equal(store.receipt("operation-1"), null);
  assert.deepEqual(store.events("conversation-1"), []);
  assert.equal(store.append("conversation-1", "user.message", { text: "committed" }), 1);
  assert.throws(() => store.transaction(() => Promise.resolve()), /synchronous/);
});

test("journal preserves full text beyond UI caps and paginates ordered exact ranges", (t) => {
  const store = storeAt(t, temporary(t));
  conversation(store);
  const text = "Exact constraint: " + "x".repeat(16000);
  store.transaction(() => {
    for (let i = 1; i <= 205; i++) store.append("conversation-1", "user.message", { text, item: i });
  });
  const first = store.events("conversation-1", { limit: 100 });
  const second = store.events("conversation-1", { after: 100, through: 150, limit: 100 });
  assert.equal(first.length, 100);
  assert.equal(first[0].payload.text, text);
  assert.equal(second.length, 50);
  assert.equal(second[0].sequence, 101);
  assert.equal(second.at(-1).sequence, 150);
  assert.equal(store.get("conversation-1").lastSequence, 205);
  assert.equal(store.get("conversation-1").revision, 0);
});

test("receipts deduplicate accepted operation results and reject conflicting reuse", (t) => {
  const store = storeAt(t, temporary(t));
  const receipt = { fingerprint: "request-v1", response: { status: "accepted" } };
  assert.deepEqual(store.putReceipt("op-1", receipt), receipt);
  assert.deepEqual(store.putReceipt("op-1", receipt), receipt);
  assert.throws(() => store.putReceipt("op-1", { response: { status: "different" } }), /different result/);
  assert.deepEqual(store.receipt("op-1"), receipt);
});

test("native mode protects agent, model and binding while allowing native session updates", (t) => {
  const store = storeAt(t, temporary(t));
  const value = conversation(store, "native");
  value.bindings[0].nativeSessionId = "native-session";
  value.bindings[0].resolvedModel = "physical-model-name";
  value.nativeHistoryUnavailable = true;
  store.save(value);
  assert.equal(store.get(value.id).bindings[0].nativeSessionId, "native-session");
  assert.throws(() => store.save({ ...value, model: "other" }), /cannot change/);
  assert.throws(() => store.save({ ...value, agent: "codex" }), /cannot change/);
  assert.throws(() => store.save({ ...value, bindings: [{ ...value.bindings[0], model: "other" }] }), /bindings cannot change/);
  assert.throws(() => store.save({ ...value, mode: "managed" }), /mode and folder/);
});

test("single-writer locking rejects live and uncertain owners and reclaims proven stale owners", (t) => {
  const root = temporary(t);
  const release = acquireDataLock(root);
  assert.throws(() => acquireDataLock(root), /Another FigLink host/);
  release(); release();
  const file = path.join(root, "writer.lock");
  const deadPid = 2147483000;
  fs.writeFileSync(file, JSON.stringify({ pid: deadPid, hostname: os.hostname(), token: "fixture-stale" }));
  const actualKill = process.kill;
  t.mock.method(process, "kill", (pid, signal) => {
    if (pid === deadPid) throw Object.assign(new Error("gone"), { code: "ESRCH" });
    return actualKill(pid, signal);
  });
  const reclaimed = acquireDataLock(root);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).pid, process.pid);
  reclaimed();
  fs.writeFileSync(file, JSON.stringify({ pid: deadPid, hostname: "some-other-host", token: "fixture-foreign" }));
  assert.throws(() => acquireDataLock(root), /Cannot establish/);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).token, "fixture-foreign");
});

test("future schemas and damaged databases are rejected without resetting their contents", (t) => {
  const root = temporary(t);
  const futureRoot = path.join(root, "future"); fs.mkdirSync(futureRoot);
  const file = path.join(futureRoot, DATABASE_FILENAME);
  const database = new DatabaseSync(file);
  database.exec("CREATE TABLE keep(value TEXT); INSERT INTO keep VALUES ('preserved'); PRAGMA user_version = 99;");
  database.close();
  assert.throws(() => createStore({ dataDir: futureRoot }), /newer/);
  const reopened = new DatabaseSync(file, { readOnly: true });
  try { assert.equal(reopened.prepare("PRAGMA user_version").get().user_version, 99); assert.equal(reopened.prepare("SELECT value FROM keep").get().value, "preserved"); }
  finally { reopened.close(); }
  assert.equal(fs.existsSync(path.join(futureRoot, "writer.lock")), false);
  const damaged = path.join(root, "damaged"); fs.mkdirSync(damaged);
  const bytes = Buffer.from("this is deliberately not a database");
  fs.writeFileSync(path.join(damaged, DATABASE_FILENAME), bytes);
  assert.throws(() => createStore({ dataDir: damaged }));
  assert.deepEqual(fs.readFileSync(path.join(damaged, DATABASE_FILENAME)), bytes);
});

test("standalone export contains committed WAL data and refuses overwrite or live-root destinations", (t) => {
  const root = temporary(t);
  const store = storeAt(t, root); conversation(store);
  store.append("conversation-1", "user.message", { text: "durable export" });
  const target = path.join(root, "export.sqlite");
  assert.equal(store.exportTo(target), target);
  const exported = new DatabaseSync(target, { readOnly: true });
  try { assert.equal(JSON.parse(exported.prepare("SELECT event FROM events").get().event).payload.text, "durable export"); }
  finally { exported.close(); }
  assert.throws(() => store.exportTo(target), /already exists/);
  assert.throws(() => store.exportTo(path.join(store.dataDir, "copy.sqlite")), /outside/);
});

test("managed directories and export parent aliases cannot escape their storage boundary", (t) => {
  const root = temporary(t);
  const outside = path.join(root, "outside"); fs.mkdirSync(outside);
  const poisoned = path.join(root, "poisoned"); fs.mkdirSync(poisoned);
  fs.symlinkSync(outside, path.join(poisoned, "attachments"), process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => createStore({ dataDir: poisoned }), /symbolic link/);
  assert.throws(() => persistAttachments([], { dataDir: poisoned }), /inside/);
  assert.deepEqual(fs.readdirSync(outside), []);
  const store = storeAt(t, root);
  const alias = path.join(root, "data-alias");
  fs.symlinkSync(store.dataDir, alias, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => store.exportTo(path.join(alias, "escaped.sqlite")), /outside/);
  assert.equal(fs.existsSync(path.join(store.dataDir, "escaped.sqlite")), false);
});

test("journal redacts known credentials, preserves operational queue text and rejects reasoning", (t) => {
  const root = temporary(t);
  const store = storeAt(t, root);
  const value = conversation(store);
  const previous = process.env.FIGMA_TOKEN;
  t.after(() => { if (previous === undefined) delete process.env.FIGMA_TOKEN; else process.env.FIGMA_TOKEN = previous; });
  process.env.FIGMA_TOKEN = "fixture-credential-never-print";
  value.queue = [{ text: process.env.FIGMA_TOKEN }]; store.save(value);
  store.append(value.id, "user.message", { text: "Keep this exact ordinary instruction " + process.env.FIGMA_TOKEN, nested: { token: "other-secret" }, authorization: "Bearer abcdefghijklmnopqrst" });
  const archived = store.events(value.id)[0].payload;
  assert.ok(archived.text.startsWith("Keep this exact ordinary instruction "));
  assert.ok(!JSON.stringify(archived).includes(process.env.FIGMA_TOKEN));
  assert.equal(archived.nested.token, "[credential redacted]");
  assert.equal(store.get(value.id).queue[0].text, process.env.FIGMA_TOKEN);
  assert.throws(() => store.append(value.id, "agent.event", { type: "thinking", text: "not stored" }), /reasoning/);
  assert.equal(store.get(value.id).lastSequence, 1);
});

test("artifacts remain exact after original deletion and reject damaged content-addressed reuse", (t) => {
  const root = temporary(t);
  const dataDir = path.join(root, "data"); fs.mkdirSync(dataDir);
  const source = path.join(root, "source.txt");
  const bytes = Buffer.from("exact evidence"); fs.writeFileSync(source, bytes);
  const [artifact] = persistAttachments([{ kind: "file", path: source }], { dataDir });
  fs.unlinkSync(source);
  assert.deepEqual(fs.readFileSync(artifact.path), bytes);
  assert.equal(artifact.artifactId, crypto.createHash("sha256").update(bytes).digest("hex"));
  fs.writeFileSync(source, bytes);
  fs.writeFileSync(artifact.path, "tampered");
  assert.throws(() => persistAttachments([{ kind: "file", path: source }], { dataDir }), /damaged/);
  assert.ok(!fs.readdirSync(path.dirname(artifact.path)).some((name) => name.startsWith(".pending-")));
});

test("failed artifact writes leave no poisoned hash and can be retried", (t) => {
  const root = temporary(t);
  const dataDir = path.join(root, "data"); fs.mkdirSync(dataDir);
  const source = path.join(root, "source.txt"); fs.writeFileSync(source, "recoverable evidence");
  const originalWrite = fs.writeFileSync;
  const mocked = t.mock.method(fs, "writeFileSync", (destination, ...args) => {
    if (typeof destination === "number") throw Object.assign(new Error("fixture disk full"), { code: "ENOSPC" });
    return originalWrite(destination, ...args);
  });
  assert.throws(() => persistAttachments([{ kind: "file", path: source }], { dataDir }), /disk full/);
  mocked.mock.restore();
  assert.deepEqual(fs.readdirSync(path.join(dataDir, "attachments")), []);
  const [artifact] = persistAttachments([{ kind: "file", path: source }], { dataDir });
  assert.equal(fs.readFileSync(artifact.path, "utf8"), "recoverable evidence");
});

test("attachment size and count gates reject rather than silently omit evidence", (t) => {
  const root = temporary(t);
  const source = path.join(root, "large.bin");
  const fd = fs.openSync(source, "w"); fs.ftruncateSync(fd, MAX_BYTES + 1); fs.closeSync(fd);
  assert.throws(() => persistAttachments([{ kind: "file", path: source }], { dataDir: root }), /25 MB/);
  assert.throws(() => persistAttachments(Array.from({ length: 31 }, () => ({ kind: "node" })), { dataDir: root }), /30/);
  assert.throws(() => validateAttachmentBatch([{ kind: "image", path: source }]), (error) => error.code === "CONTEXT_IMAGE_OVERFLOW");
  assert.throws(() => validateAttachmentBatch([{ kind: "image", path: path.join(root, "missing.png") }]), (error) => error.code === "CONTEXT_IMAGE_UNAVAILABLE");
});
