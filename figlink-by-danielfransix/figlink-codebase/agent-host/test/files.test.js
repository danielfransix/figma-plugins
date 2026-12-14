"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const { spawnSync } = require("node:child_process");
const WebSocket = require("ws");
const { createServer } = require("../server");
const { createFiles, sanitizeName, MAX_UPLOAD_BYTES } = require("../lib/files");
const claude = require("../adapters/claude");
const codex = require("../adapters/codex");

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const b64 = (s) => Buffer.from(s).toString("base64");

// Fake child process for the dialog. script(child) decides what happens.
function fakeSpawn(script, calls) {
  return (cmd, args, opts) => {
    if (calls) calls.push({ cmd, args, opts });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", null);
    setImmediate(() => script(child));
    return child;
  };
}

test("saveUpload writes and sanitizes", () => {
  const stateDir = tmp("figlink-up-");
  try {
    const f = createFiles({ stateDir });
    const r = f.saveUpload({ name: "notes.txt", data: b64("hello") });
    assert.strictEqual(r.name, "notes.txt");
    assert.strictEqual(r.size, 5);
    assert.ok(path.isAbsolute(r.path));
    assert.strictEqual(fs.readFileSync(r.path, "utf8"), "hello");
    assert.match(path.relative(path.join(stateDir, "uploads"), r.path).replace(/\\/g, "/"), /^[0-9a-f]{16}\/notes\.txt$/);

    const evil = f.saveUpload({ name: "..\\..\\evil.txt", data: b64("x") });
    assert.strictEqual(evil.name, "evil.txt");
    assert.ok(evil.path.startsWith(path.join(stateDir, "uploads")));
    const evil2 = f.saveUpload({ name: "../../etc/pass\u0000wd", data: b64("x") });
    assert.strictEqual(evil2.name, "passwd");

    assert.strictEqual(sanitizeName(""), "file");
    assert.strictEqual(sanitizeName(undefined), "file");
    assert.strictEqual(sanitizeName("a/b/"), "file");
    const long = sanitizeName("x".repeat(300) + ".png");
    assert.ok(long.length <= 120 && long.endsWith(".png"));
  } finally { fs.rmSync(stateDir, { recursive: true, force: true }); }
});

test("saveUpload rejects over 25 MB and missing data", () => {
  const stateDir = tmp("figlink-up-");
  try {
    const f = createFiles({ stateDir });
    const big = Buffer.alloc(MAX_UPLOAD_BYTES + 1).toString("base64");
    assert.throws(() => f.saveUpload({ name: "big.bin", data: big }), /25 MB/);
    assert.throws(() => f.saveUpload({ name: "a.txt" }), /Missing/);
    const ok = Buffer.alloc(MAX_UPLOAD_BYTES).toString("base64");
    assert.strictEqual(f.saveUpload({ name: "ok.bin", data: ok }).size, MAX_UPLOAD_BYTES);
  } finally { fs.rmSync(stateDir, { recursive: true, force: true }); }
});

test("cleanOldUploads removes only old folders", () => {
  const stateDir = tmp("figlink-up-");
  try {
    const f = createFiles({ stateDir });
    const fresh = f.saveUpload({ name: "new.txt", data: b64("n") });
    const old = f.saveUpload({ name: "old.txt", data: b64("o") });
    const oldDir = path.dirname(old.path);
    const past = new Date(Date.now() - 8 * 86400000);
    fs.utimesSync(oldDir, past, past);
    assert.strictEqual(f.cleanOldUploads(7), 1);
    assert.ok(fs.existsSync(fresh.path));
    assert.ok(!fs.existsSync(oldDir));
  } finally { fs.rmSync(stateDir, { recursive: true, force: true }); }
});

test("pickFiles: windows command, paths, cancel, busy, error", async () => {
  const calls = [];
  const dir = tmp("figlink-pick-");
  try {
    let release;
    const gate = new Promise((r) => { release = r; });
    const f = createFiles({
      stateDir: dir, platform: "win32",
      spawn: fakeSpawn(async (c) => { await gate; c.stdout.emit("data", "C:\\a\\one.txt\r\nC:\\a\\two é.png\r\n"); c.emit("close", 0); }, calls),
    });
    const p1 = f.pickFiles({ folder: dir });
    const busy = await f.pickFiles({});
    assert.match(busy.error, /already open/);
    release();
    const r = await p1;
    assert.deepStrictEqual(r.paths, ["C:\\a\\one.txt", "C:\\a\\two é.png"]);
    assert.strictEqual(calls[0].cmd, "powershell.exe");
    assert.deepStrictEqual(calls[0].args.slice(0, 3), ["-NoProfile", "-STA", "-Command"]);
    assert.match(calls[0].args[3], /OpenFileDialog/);
    assert.match(calls[0].args[3], /TopMost/);
    assert.strictEqual(calls[0].opts.env.FIGLINK_PICK_DIR, path.resolve(dir));

    const cancel = createFiles({ stateDir: dir, platform: "win32", spawn: fakeSpawn((c) => c.emit("close", 0)) });
    assert.deepStrictEqual(await cancel.pickFiles({}), { paths: [], cancelled: true });

    const noZenity = createFiles({ stateDir: dir, platform: "linux", spawn: fakeSpawn((c) => c.emit("error", Object.assign(new Error("x"), { code: "ENOENT" }))) });
    assert.strictEqual((await noZenity.pickFiles({})).error, "No file dialog available");
    // dialog is free again after an error
    assert.strictEqual((await noZenity.pickFiles({})).error, "No file dialog available");

    const mac = createFiles({ stateDir: dir, platform: "darwin", spawn: fakeSpawn((c) => { c.stderr.emit("data", "execution error: User canceled. (-128)"); c.emit("close", 1); }, calls) });
    assert.strictEqual((await mac.pickFiles({})).cancelled, true);
    assert.strictEqual(calls[calls.length - 1].cmd, "osascript");
    assert.ok(calls[calls.length - 1].args.some((a) => /multiple selections allowed/.test(a)));

    const zen = createFiles({ stateDir: dir, platform: "linux", spawn: fakeSpawn((c) => { c.stdout.emit("data", "/home/a/x.txt\n/home/a/y.txt\n"); c.emit("close", 0); }, calls) });
    assert.deepStrictEqual((await zen.pickFiles({})).paths, ["/home/a/x.txt", "/home/a/y.txt"]);
    assert.strictEqual(calls[calls.length - 1].cmd, "zenity");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("pickFiles: macOS preserves special filenames and passes the folder as data", async (t) => {
  const dir = tmp("figlink-mac-pick-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const folder = path.join(dir, process.platform === "win32" ? "Folder é 'quoted' $value" : 'Folder é "quoted" $value');
  fs.mkdirSync(folder);
  const calls = [];
  const picker = createFiles({
    stateDir: dir, platform: "darwin",
    spawn: fakeSpawn((child) => {
      child.stdout.emit("data", "/Users/test/notes é.txt \n/Users/test/line%0Abreak%0D.txt\n/Users/test/literal%250A.txt\n");
      child.emit("close", 0);
    }, calls),
  });
  assert.deepStrictEqual((await picker.pickFiles({ folder })).paths, [
    "/Users/test/notes é.txt ", "/Users/test/line\nbreak\r.txt", "/Users/test/literal%0A.txt",
  ]);
  assert.strictEqual(calls[0].cmd, "osascript");
  assert.strictEqual(calls[0].args.at(-1), path.resolve(folder));
  assert.ok(!calls[0].args.slice(0, -1).some((arg) => arg.includes(folder)));
  assert.ok(calls[0].args.includes('set filePath to my replaceText("%", "%25", filePath)'));
  assert.ok(calls[0].args.includes('set filePath to my replaceText(linefeed, "%0A", filePath)'));
  assert.strictEqual(calls[0].opts.shell, undefined);
});

test("pickFiles: native macOS compiles the complete AppleScript without opening a dialog", { skip: process.platform !== "darwin" }, async (t) => {
  const dir = tmp("figlink-mac-compile-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const picker = createFiles({ stateDir: dir, platform: "darwin", spawn: fakeSpawn((child) => child.emit("close", 0), calls) });
  await picker.pickFiles();
  const lines = [];
  for (let i = 0; i < calls[0].args.length - 1; i += 2) {
    assert.strictEqual(calls[0].args[i], "-e");
    lines.push(calls[0].args[i + 1]);
  }
  const source = path.join(dir, "picker.applescript");
  fs.writeFileSync(source, lines.join("\n"));
  const compiled = spawnSync("/usr/bin/osacompile", ["-o", path.join(dir, "picker.scpt"), source], { encoding: "utf8", timeout: 15000 });
  assert.ifError(compiled.error);
  assert.strictEqual(compiled.status, 0, compiled.stderr || compiled.stdout);
});

test("pickFiles: macOS failures are not reported as cancellation or successful selections", async (t) => {
  const dir = tmp("figlink-mac-failure-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const stdout of ["", "/Users/test/partial.txt\n"]) {
    const picker = createFiles({ stateDir: dir, platform: "darwin", spawn: fakeSpawn((child) => {
      child.stdout.emit("data", stdout);
      child.emit("close", 1);
    }) });
    assert.match((await picker.pickFiles()).error, /File dialog failed: exit 1/);
  }
});

test("pickFiles: timeout wins over synchronous close and frees the dialog", async (t) => {
  const dir = tmp("figlink-mac-timeout-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const picker = createFiles({ stateDir: dir, platform: "darwin", timeoutMs: 5, spawn: fakeSpawn(() => {}) });
  assert.deepStrictEqual(await picker.pickFiles(), { paths: [], error: "File dialog timed out" });
  assert.deepStrictEqual(await picker.pickFiles(), { paths: [], error: "File dialog timed out" });
});

function client(port) {
  const ws = new WebSocket("ws://127.0.0.1:" + port, { headers: { Origin: "http://localhost:3000" } });
  const inbox = [];
  const waiters = [];
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    inbox.push(m);
    for (const w of waiters.slice()) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  return {
    ws, inbox,
    open: () => new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); }),
    send: (m) => ws.send(JSON.stringify(m)),
    wait(pred, ms = 3000) {
      const hit = inbox.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("timeout waiting")), ms);
        waiters.push({ pred, resolve: (m) => { clearTimeout(t); resolve(m); } });
      });
    },
  };
}

test("router: file.pick, file.upload and attachment round trip", async (t) => {
  const stateDir = tmp("figlink-host-state-");
  const work = tmp("figlink-host-work-");
  let mode = "paths";
  const dialog = {
    cleanOldUploads: () => 0,
    saveUpload: createFiles({ stateDir }).saveUpload,
    pickFiles: async () => (mode === "paths" ? { paths: ["/x/a.txt", "/x/b.png"] } : mode === "cancel" ? { paths: [], cancelled: true } : { paths: [], error: "A file dialog is already open" }),
  };
  const host = await createServer({ port: 0, stateDir, enableFake: true, quiet: true, files: dialog });
  t.after(async () => { await host.close(); fs.rmSync(stateDir, { recursive: true, force: true }); fs.rmSync(work, { recursive: true, force: true }); });
  const c = client(host.port);
  await c.open();
  c.send({ type: "hello", token: host.token, client: "plugin", version: "1" });
  await c.wait((m) => m.type === "hello.ok");

  await t.test("file.pick", async () => {
    c.send({ type: "file.pick", reqId: 10, folder: work });
    const r = await c.wait((m) => m.type === "file.picked" && m.reqId === 10);
    assert.deepStrictEqual(r.paths, ["/x/a.txt", "/x/b.png"]);
    mode = "cancel";
    c.send({ type: "file.pick", reqId: 11 });
    const x = await c.wait((m) => m.type === "file.picked" && m.reqId === 11);
    assert.strictEqual(x.cancelled, true);
    assert.deepStrictEqual(x.paths, []);
    mode = "busy";
    c.send({ type: "file.pick", reqId: 12 });
    const b = await c.wait((m) => m.type === "file.picked" && m.reqId === 12);
    assert.match(b.error, /already open/);
  });

  await t.test("file.upload then chat with file attachment", async () => {
    c.send({ type: "file.upload", reqId: 20, name: "..\\..\\evil.txt", mime: "text/plain", data: b64("payload") });
    const u = await c.wait((m) => m.type === "file.uploaded" && m.reqId === 20);
    assert.strictEqual(u.name, "evil.txt");
    assert.strictEqual(u.size, 7);
    assert.ok(u.path.startsWith(path.join(stateDir, "uploads")));
    assert.strictEqual(fs.readFileSync(u.path, "utf8"), "payload");

    c.send({ type: "file.upload", reqId: 21, name: "a.txt", mime: "text/plain" });
    const e = await c.wait((m) => m.type === "error" && m.reqId === 21);
    assert.ok(e.message);

    c.send({ type: "chat.start", chatId: "f1", folder: work, agent: "fake", sessionId: null, model: "fake-fast", permissionMode: "manual", transport: "cli" });
    await c.wait((m) => m.type === "chat.started" && m.chatId === "f1");
    c.send({ type: "chat.send", chatId: "f1", text: "look", attachments: [{ kind: "file", path: u.path, name: u.name, size: u.size }] });
    const ev = await c.wait((m) => m.type === "chat.event" && m.event.type === "text" && /Attached files:/.test(m.event.text));
    const promoted = await c.wait((m) => m.type === "chat.user_message" && m.chatId === "f1");
    const durable = promoted.attachments[0].path;
    assert.notStrictEqual(durable, u.path);
    assert.strictEqual(fs.readFileSync(durable, "utf8"), "payload");
    assert.ok(ev.event.text.includes(durable));
    const p = await c.wait((m) => m.type === "permission.request");
    c.send({ type: "permission.respond", requestId: p.requestId, allow: true });
    await c.wait((m) => m.type === "chat.event" && m.event.type === "done");
    c.send({ type: "chat.close", chatId: "f1" });
  });

  c.ws.close();
});

test("adapters build file attachment text", () => {
  const att = [
    { kind: "node", id: "1:2", name: "Card", type: "FRAME", width: 10, height: 20 },
    { kind: "file", path: "C:\\docs\\spec.pdf", name: "spec.pdf" },
    { kind: "file", path: "/tmp/b.txt", name: "b.txt" },
  ];
  const header = "Attached files (read them with your file tools):\n- C:\\docs\\spec.pdf\n- /tmp/b.txt";

  const blocks = claude._buildBlocks("do it", att);
  const text = blocks[blocks.length - 1].text;
  assert.ok(text.includes(header));
  assert.ok(text.startsWith("Selected layers:"));
  assert.ok(text.endsWith("do it"));
  assert.strictEqual(claude._buildBlocks("hi", []).pop().text, "hi");

  const cx = codex._describeAttachments(att);
  assert.ok(cx.includes(header));
  assert.ok(cx.startsWith("Selected layers:"));
  assert.strictEqual(codex._describeAttachments([{ kind: "file", path: "/z", name: "z" }]), "Attached files (read them with your file tools):\n- /z");
  assert.strictEqual(codex._describeAttachments([]), "");
});
