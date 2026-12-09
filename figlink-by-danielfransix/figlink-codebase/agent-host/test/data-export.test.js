"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { createStore, acquireDataLock, DATABASE_FILENAME } = require("../lib/conversation-store");
const { exportData, restoreData, remapPaths } = require("../data");
const { createConversationService } = require("../lib/conversation-service");

const CLI = path.resolve(__dirname, "../data.js");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=", "base64");

function temporaryRoot(t) {
  const parent = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "figlink-export-test-"));
  t.after(() => {
    const resolved = path.resolve(root);
    assert.equal(path.dirname(resolved), parent);
    assert.ok(path.basename(resolved).startsWith("figlink-export-test-"));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return root;
}

function hash(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function manifest(directory) { return JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8")); }
function writeManifest(directory, value) { fs.writeFileSync(path.join(directory, "manifest.json"), JSON.stringify(value)); }
function refreshDatabaseChecksum(directory) {
  const value = manifest(directory);
  const file = path.join(directory, DATABASE_FILENAME);
  const entry = value.files.find((item) => item.path === DATABASE_FILENAME);
  entry.size = fs.statSync(file).size;
  entry.sha256 = hash(file);
  writeManifest(directory, value);
}

function fixture(t) {
  const root = temporaryRoot(t);
  const dataDir = path.join(root, "source data");
  const workspace = path.join(root, "workspace");
  fs.mkdirSync(workspace);
  const originalImage = path.join(workspace, "original.png");
  fs.writeFileSync(originalImage, PNG);
  const store = createStore({ dataDir });
  const managed = store.createConversation({ id: "managed-1", mode: "managed", folder: workspace, agent: "fake", model: "requested-model", sessionId: "provider-managed-1" });
  const native = store.createConversation({ id: "native-1", mode: "native", folder: workspace, agent: "fake", model: "fixed-model", sessionId: "provider-native-1" });
  const image = path.join(dataDir, "attachments", "image.png");
  const handoff = path.join(dataDir, "handoffs", "summary.md");
  fs.writeFileSync(image, PNG);
  fs.mkdirSync(path.dirname(handoff));
  fs.writeFileSync(handoff, "# Current task\nKeep the accepted image intact.\n");
  managed.bindings[0].deliveredThrough = 9;
  managed.bindings[0].continuity = "verified";
  managed.bindings[0].resolvedModel = "provider-resolved-model";
  managed.artifact = { path: image, cwd: workspace };
  managed.operationResults = { "switch-fixture": { sessionId: "old-operation-session", nested: { nativeSessionId: "old-nested-session" } } };
  store.save(managed);
  store.append(managed.id, "message.user", { text: "Inspect the original image", attachments: [{ kind: "image", path: image, mime: "image/png" }], handoffPath: handoff });
  store.append(managed.id, "message.assistant", { text: "Image received.", nativeSessionId: "historical-event-session" });
  store.putReceipt("operation-1", { fingerprint: "f".repeat(64), response: { type: "chat.accepted", conversationId: managed.id, sessionId: "old-receipt-session", artifactPath: image } });
  store.close();
  const secret = "fixture-pairing-credential-not-for-export";
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({ token: secret }));
  fs.mkdirSync(path.join(dataDir, "provider-native"));
  fs.writeFileSync(path.join(dataDir, "provider-native", "session.jsonl"), "provider-only native history");
  fs.writeFileSync(path.join(dataDir, "backups", "older.sqlite"), "older backup excluded from export");
  return { root, dataDir, workspace, managed, native, image, handoff, originalImage, secret };
}

function exportedFixture(t) {
  const value = fixture(t);
  const directory = path.join(value.root, "portable export");
  exportData(directory, { dataDir: value.dataDir });
  return { ...value, directory };
}

function childEnv(extra) {
  const env = {};
  for (const name of ["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "PATHEXT"]) if (process.env[name] !== undefined) env[name] = process.env[name];
  return { ...env, ...extra };
}

test("export/restore preserves canonical history and original artifacts without configuration or provider files", (t) => {
  const f = exportedFixture(t);
  const exported = manifest(f.directory);
  const exportedDbHash = hash(path.join(f.directory, DATABASE_FILENAME));
  assert.deepEqual(exported.files.map((file) => file.path).sort(), ["attachments/image.png", DATABASE_FILENAME, "handoffs/summary.md"].sort());
  assert.equal(exported.coverage.providerNativeSessionFiles, false);
  assert.equal(exported.coverage.pairingAndConfiguration, false);
  assert.ok(!fs.existsSync(path.join(f.directory, "config.json")));
  assert.ok(!fs.existsSync(path.join(f.directory, "provider-native")));
  assert.ok(!fs.existsSync(path.join(f.directory, "backups")));
  for (const entry of exported.files) {
    const file = path.join(f.directory, ...entry.path.split("/"));
    assert.equal(hash(file), entry.sha256);
    assert.equal(fs.statSync(file).size, entry.size);
  }
  const target = path.join(f.root, "relocated data");
  fs.mkdirSync(target);
  const retainedConfiguration = JSON.stringify({ token: "different local fixture credential" });
  fs.writeFileSync(path.join(target, "config.json"), retainedConfiguration);
  const result = restoreData(f.directory, { dataDir: target });
  assert.deepEqual(result.conversations, { managed: 1, native: 1 });
  assert.equal(fs.readFileSync(path.join(target, "config.json"), "utf8"), retainedConfiguration);
  assert.deepEqual(fs.readFileSync(path.join(target, "attachments", "image.png")), PNG);
  assert.deepEqual(fs.readFileSync(f.originalImage), PNG);
  assert.equal(hash(path.join(f.directory, DATABASE_FILENAME)), exportedDbHash, "restore must not rewrite the export");
  assert.equal(fs.readFileSync(path.join(target, "handoffs", "summary.md"), "utf8"), fs.readFileSync(f.handoff, "utf8"));
  assert.ok(!fs.readdirSync(target).some((name) => name.startsWith(".restore-")), "successful restore removes only its own staging copy");
  const restored = createStore({ dataDir: target });
  try {
    const record = restored.get(f.managed.id);
    assert.equal(record.folder, f.workspace, "workspace relocation must remain deliberate");
    assert.equal(record.model, "requested-model");
    assert.equal(record.bindings[0].model, "requested-model");
    assert.equal(record.sessionId, null);
    assert.equal(record.bindings[0].nativeSessionId, null);
    assert.equal(record.bindings[0].deliveredThrough, 0);
    assert.equal(record.bindings[0].continuity, "unknown");
    assert.equal(record.bindings[0].needsContext, true);
    assert.equal(record.bindings[0].resolvedModel, undefined);
    assert.equal(record.artifact.path, path.join(target, "attachments", "image.png"));
    assert.equal(record.artifact.cwd, f.workspace);
    assert.equal(record.operationResults["switch-fixture"].sessionId, null);
    assert.equal(record.operationResults["switch-fixture"].nested.nativeSessionId, null);
    assert.ok(record.restoreMetadata.nativeSessionIds.includes("provider-managed-1"));
    const events = restored.events(record.id);
    assert.deepEqual(events.map((event) => event.sequence), [1, 2]);
    assert.equal(events[0].payload.attachments[0].path, path.join(target, "attachments", "image.png"));
    assert.equal(events[0].payload.handoffPath, path.join(target, "handoffs", "summary.md"));
    assert.equal(events[1].payload.nativeSessionId, "historical-event-session", "historical event identity is not fabricated");
    const native = restored.get(f.native.id);
    assert.equal(native.nativeHistoryUnavailable, true);
    assert.equal(native.recoveryRequired, true);
    assert.match(native.recoveryMessage, /provider.native session files/i);
    assert.equal(native.bindings[0].nativeSessionId, null);
    assert.equal(native.sessionId, null);
    const receipt = restored.receipt("operation-1");
    assert.equal(receipt.fingerprint, "f".repeat(64));
    assert.equal(receipt.response.sessionId, null);
    assert.equal(receipt.response.artifactPath, path.join(target, "attachments", "image.png"));
  } finally { restored.close(); }
  const original = createStore({ dataDir: f.dataDir });
  try { assert.equal(original.get(f.managed.id).bindings[0].nativeSessionId, "provider-managed-1"); }
  finally { original.close(); }
});

test("actual CLI export/restore uses temporary launcher env roots and never prints fixture credentials", (t) => {
  const f = fixture(t);
  const environmentFile = path.join(f.root, "fixture.env");
  fs.writeFileSync(environmentFile, `FIGLINK_DATA_DIR=${f.dataDir}\nFIGMA_TOKEN=${f.secret}\n`);
  const directory = path.join(f.root, "cli export");
  const exported = spawnSync(process.execPath, [CLI, "export", directory], { cwd: f.workspace, env: childEnv({ FIGLINK_ENV_FILE: environmentFile }), encoding: "utf8", timeout: 15000 });
  assert.equal(exported.status, 0, exported.stderr);
  assert.equal(JSON.parse(exported.stdout).operation, "export");
  assert.ok(!exported.stdout.includes(f.secret));
  assert.ok(!exported.stderr.includes(f.secret));
  const target = path.join(f.root, "cli restored");
  const restored = spawnSync(process.execPath, [CLI, "restore", directory], { cwd: f.workspace, env: childEnv({ FIGLINK_ENV_FILE: environmentFile, FIGLINK_DATA_DIR: target }), encoding: "utf8", timeout: 15000 });
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(JSON.parse(restored.stdout).dataDir, target);
  assert.ok(!restored.stdout.includes(f.secret));
  assert.ok(!restored.stderr.includes(f.secret));
  assert.deepEqual(fs.readFileSync(path.join(target, "attachments", "image.png")), PNG);
  assert.ok(!fs.existsSync(path.join(target, "config.json")));
});

test("restored native history cannot be resumed or unblocked by discarding pending work", async (t) => {
  const f = exportedFixture(t);
  const target = path.join(f.root, "restored native fixture");
  restoreData(f.directory, { dataDir: target });
  const store = createStore({ dataDir: target });
  let adapterCalls = 0;
  const service = createConversationService({ store, dataDir: target, getAdapter() { adapterCalls++; throw new Error("A restored unavailable native session must not invoke an adapter"); } });
  const replies = [];
  const send = (message) => replies.push(message);
  try {
    await service.handle({ type: "chat.attach", conversationId: f.native.id, chatId: "native-restored-view", reqId: "attach-native" }, send);
    const snapshot = replies.find((message) => message.type === "chat.snapshot");
    assert.equal(snapshot.nativeHistoryUnavailable, true);
    assert.equal(snapshot.recoveryRequired, true);
    assert.equal(snapshot.sessionId, null);
    await service.handle({ type: "chat.recover", conversationId: f.native.id, action: "discard_pending", reqId: "recover-native" }, send);
    assert.equal(replies.find((message) => message.reqId === "recover-native").code, "NATIVE_HISTORY_UNAVAILABLE");
    await service.handle({ type: "chat.send", conversationId: f.native.id, messageId: "must-not-run", text: "Do not execute", reqId: "send-native" }, send);
    assert.equal(replies.find((message) => message.reqId === "send-native").code, "RECOVERY_REQUIRED");
    assert.equal(adapterCalls, 0);
    assert.equal(store.get(f.native.id).nativeHistoryUnavailable, true);
  } finally { service.close(); store.close(); }
});

test("restored interrupted managed work remains held for explicit review and never auto-replays", async (t) => {
  const f = fixture(t);
  const original = createStore({ dataDir: f.dataDir });
  const record = original.get(f.managed.id);
  record.queue = [{ messageId: "queued-work", text: "Do not rerun automatically", attachments: [], bindingId: record.activeBindingId, options: {}, status: "queued" }];
  record.inFlight = { messageId: "unknown-work", status: "running" };
  original.save(record); original.close();
  const directory = path.join(f.root, "interrupted export");
  exportData(directory, { dataDir: f.dataDir });
  const target = path.join(f.root, "restored interrupted");
  restoreData(directory, { dataDir: target });
  const restored = createStore({ dataDir: target });
  let adapterCalls = 0;
  const service = createConversationService({ store: restored, dataDir: target, getAdapter() { adapterCalls++; throw new Error("Restore must not replay queued work"); } });
  const replies = [];
  try {
    const value = restored.get(record.id);
    assert.equal(value.recoveryRequired, true);
    assert.equal(value.queue[0].messageId, "queued-work");
    assert.equal(value.inFlight.messageId, "unknown-work");
    assert.equal(value.bindings[0].needsContext, true);
    await service.handle({ type: "chat.attach", conversationId: value.id, chatId: "managed-restored-view" }, (message) => replies.push(message));
    assert.equal(replies.find((message) => message.type === "chat.snapshot").recoveryRequired, true);
    assert.equal(adapterCalls, 0);
    assert.equal(restored.get(value.id).queue[0].messageId, "queued-work");
  } finally { service.close(); restored.close(); }
});

test("active writer locks refuse both export and restore", (t) => {
  const f = exportedFixture(t);
  const store = createStore({ dataDir: f.dataDir });
  try { assert.throws(() => exportData(path.join(f.root, "while running"), { dataDir: f.dataDir }), /another figlink host|writer lock/i); }
  finally { store.close(); }
  const target = path.join(f.root, "locked target");
  fs.mkdirSync(target);
  const release = acquireDataLock(target);
  try { assert.throws(() => restoreData(f.directory, { dataDir: target }), /another figlink host|writer lock/i); }
  finally { release(); }
  assert.ok(!fs.existsSync(path.join(target, DATABASE_FILENAME)));
});

test("export never overwrites an existing destination or writes under its source data", (t) => {
  const f = fixture(t);
  const directory = path.join(f.root, "already exists");
  fs.mkdirSync(directory);
  fs.writeFileSync(path.join(directory, "keep.txt"), "keep this existing file");
  assert.throws(() => exportData(directory, { dataDir: f.dataDir }), /exist/i);
  assert.equal(fs.readFileSync(path.join(directory, "keep.txt"), "utf8"), "keep this existing file");
  assert.throws(() => exportData(path.join(f.dataDir, "nested export"), { dataDir: f.dataDir }), /outside/i);
  assert.ok(!fs.existsSync(path.join(f.dataDir, "nested export")));
});

test("restore refuses populated database/artifact/backup targets without changing their files", async (t) => {
  const f = exportedFixture(t);
  for (const name of [DATABASE_FILENAME, "attachments/keep.txt", "handoffs/keep.txt", "backups/keep.sqlite"]) {
    await t.test(name, () => {
      const target = path.join(f.root, "target-" + name.replace(/[^a-z0-9]/gi, "-"));
      const existing = path.join(target, ...name.split("/"));
      fs.mkdirSync(path.dirname(existing), { recursive: true });
      fs.writeFileSync(existing, "keep prior data");
      assert.throws(() => restoreData(f.directory, { dataDir: target }), /empty/i);
      assert.equal(fs.readFileSync(existing, "utf8"), "keep prior data");
      assert.ok(!fs.existsSync(path.join(target, "writer.lock")));
    });
  }
});

test("checksum corruption is rejected before the target data directory is created", (t) => {
  const f = exportedFixture(t);
  fs.appendFileSync(path.join(f.directory, "attachments", "image.png"), "damaged");
  const target = path.join(f.root, "must not exist");
  assert.throws(() => restoreData(f.directory, { dataDir: target }), /checksum/i);
  assert.ok(!fs.existsSync(target));
  assert.deepEqual(fs.readFileSync(f.originalImage), PNG);
});

test("traversal paths and unexpected files are rejected before local mutation", async (t) => {
  for (const variation of ["traversal", "duplicate", "unexpected-file"]) {
    await t.test(variation, (sub) => {
      const f = exportedFixture(sub);
      const value = manifest(f.directory);
      if (variation === "traversal") value.files[0].path = "attachments/../../escape.txt";
      if (variation === "duplicate") value.files.push({ ...value.files[0] });
      if (variation === "unexpected-file") fs.writeFileSync(path.join(f.directory, "unlisted.txt"), "unlisted");
      writeManifest(f.directory, value);
      const target = path.join(f.root, "untouched");
      assert.throws(() => restoreData(f.directory, { dataDir: target }), /unsafe|duplicate|unexpected/i);
      assert.ok(!fs.existsSync(target));
      assert.ok(!fs.existsSync(path.join(f.root, "escape.txt")));
    });
  }
});

test("future format, future SQLite schema and damaged SQLite are rejected independently of valid file hashes", async (t) => {
  for (const variation of ["format", "schema", "database"]) {
    await t.test(variation, (sub) => {
      const f = exportedFixture(sub);
      if (variation === "format") { const value = manifest(f.directory); value.formatVersion = 999; writeManifest(f.directory, value); }
      else if (variation === "schema") {
        const database = new DatabaseSync(path.join(f.directory, DATABASE_FILENAME));
        database.exec("PRAGMA user_version = 999;"); database.close();
        refreshDatabaseChecksum(f.directory);
      } else { fs.writeFileSync(path.join(f.directory, DATABASE_FILENAME), "not a SQLite database"); refreshDatabaseChecksum(f.directory); }
      const target = path.join(f.root, "untouched");
      assert.throws(() => restoreData(f.directory, { dataDir: target }), /supported|schema|database|damaged/i);
      assert.ok(!fs.existsSync(target));
    });
  }
});

test("directory symlinks/junctions are refused in exports and destination ancestors", (t) => {
  const f = exportedFixture(t);
  const outside = path.join(f.root, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "keep.txt"), "outside original");
  const entryLink = path.join(f.directory, "attachments", "escape");
  try { fs.symlinkSync(outside, entryLink, process.platform === "win32" ? "junction" : "dir"); }
  catch (error) { if (["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) { t.skip("Filesystem does not permit fixture directory links"); return; } throw error; }
  const target = path.join(f.root, "untouched");
  assert.throws(() => restoreData(f.directory, { dataDir: target }), /symbolic|junction/i);
  assert.ok(!fs.existsSync(target));
  const destinationLink = path.join(f.root, "destination alias");
  fs.symlinkSync(outside, destinationLink, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => exportData(path.join(destinationLink, "escaped export"), { dataDir: f.dataDir }), /symbolic|junction/i);
  assert.ok(!fs.existsSync(path.join(outside, "escaped export")));
  assert.equal(fs.readFileSync(path.join(outside, "keep.txt"), "utf8"), "outside original");
});

test("failed publication keeps private staging inside the data root and never publishes a partial database", (t) => {
  const f = exportedFixture(t);
  const exportHash = hash(path.join(f.directory, DATABASE_FILENAME));
  const target = path.join(f.root, "target with config");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "config.json"), "retained local configuration");
  const realLink = fs.linkSync;
  t.mock.method(fs, "linkSync", (source, destination) => {
    if (destination === path.join(target, DATABASE_FILENAME)) throw new Error("fixture refused final database publication");
    return realLink(source, destination);
  });
  assert.throws(() => restoreData(f.directory, { dataDir: target }), /fixture refused.*kept/i);
  assert.ok(!fs.existsSync(path.join(target, DATABASE_FILENAME)));
  assert.equal(fs.readFileSync(path.join(target, "config.json"), "utf8"), "retained local configuration");
  const stages = fs.readdirSync(target).filter((name) => name.startsWith(".restore-"));
  assert.equal(stages.length, 1);
  assert.ok(fs.existsSync(path.join(target, stages[0], DATABASE_FILENAME)));
  assert.ok(!fs.readdirSync(f.root).some((name) => /^\.(?:figlink-)?restore-/.test(name)));
  assert.equal(hash(path.join(f.directory, DATABASE_FILENAME)), exportHash);
  assert.ok(!fs.existsSync(path.join(target, "writer.lock")));
});

test("path relocation respects Windows/POSIX roots, literal message text and unchanged workspace paths", () => {
  const target = path.join(os.tmpdir(), "relocated-fixture");
  const windows = remapPaths({ path: "C:\\old\\data\\attachments\\image.png", folder: "C:\\old\\data\\workspace", text: "Please inspect C:\\old\\data\\attachments\\image.png", outside: "C:\\old\\database\\keep.png" }, "C:\\old\\data", target);
  assert.equal(windows.path, path.join(target, "attachments", "image.png"));
  assert.equal(windows.folder, "C:\\old\\data\\workspace");
  assert.equal(windows.text, "Please inspect C:\\old\\data\\attachments\\image.png");
  assert.equal(windows.outside, "C:\\old\\database\\keep.png");
  const posix = remapPaths({ path: "/old/data/handoffs/context.md", outside: "/old/DATA/keep.md", cwd: "/old/data/workspace" }, "/old/data", target);
  assert.equal(posix.path, path.join(target, "handoffs", "context.md"));
  assert.equal(posix.outside, "/old/DATA/keep.md");
  assert.equal(posix.cwd, "/old/data/workspace");
});
