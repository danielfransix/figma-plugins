"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { spawnSync } = require("node:child_process");
const { readPairingToken, verifyPairingToken, copyToken, main } = require("../pairing");
const token = "fixture-pairing-value-only";

test("token retrieval is read-only and never initializes missing or corrupt config", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-pairing-"));
  t.after(() => { assert.equal(path.dirname(directory), os.tmpdir()); fs.rmSync(directory, { recursive: true, force: true }); });
  const file = path.join(directory, "config.json");
  assert.throws(() => readPairingToken(directory), /no configuration was changed/);
  assert.equal(fs.existsSync(file), false);
  fs.writeFileSync(file, "broken-json");
  assert.throws(() => readPairingToken(directory), /no configuration was changed/);
  assert.equal(fs.readFileSync(file, "utf8"), "broken-json");
  const content = JSON.stringify({ token, folders: [] }); fs.writeFileSync(file, content);
  assert.equal(readPairingToken(directory), token);
  assert.equal(fs.readFileSync(file, "utf8"), content);
});

function socketClass(reply) {
  return class extends EventEmitter {
    constructor(url) { super(); assert.equal(url, "ws://127.0.0.1:12345"); queueMicrotask(() => this.emit("open")); }
    send(raw) {
      const message = JSON.parse(raw); assert.equal(message.type, "hello"); assert.equal(message.token, token);
      if (reply) queueMicrotask(() => this.emit("message", JSON.stringify({ type: reply })));
    }
    close() { this.emit("close"); }
    terminate() {}
  };
}
test("verification performs only hello and reports mismatch without disclosing credentials", async () => {
  await verifyPairingToken(token, { port: 12345, WebSocket: socketClass("hello.ok") });
  await assert.rejects(verifyPairingToken(token, { port: 12345, WebSocket: socketClass("hello.error") }), error => /does not match/.test(error.message) && !error.message.includes(token));
  await assert.rejects(verifyPairingToken(token, { port: 12345, WebSocket: socketClass(null), timeoutMs: 5 }), /did not answer/);
});

for (const platform of ["win32", "darwin"]) test(`clipboard on ${platform} sends the token through stdin, never command arguments`, () => {
  let called = false;
  copyToken(token, { platform, spawnSync(command, args, options) {
    called = true; assert.ok(!command.includes(token)); assert.ok(!JSON.stringify(args).includes(token));
    assert.equal(options.input, token); assert.equal(options.windowsHide, true); return { status: 0 };
  } });
  assert.equal(called, true);
});

test("copy and show verify first; default output never exposes the token", async () => {
  const order = [], messages = [];
  const dependencies = { loadEnv() { order.push("env"); }, readToken() { order.push("read"); return token; },
    async verify(value) { assert.equal(value, token); order.push("verify"); },
    copy(value) { assert.equal(value, token); order.push("copy"); }, output(value) { messages.push(value); } };
  await main([], dependencies);
  assert.deepEqual(order, ["env", "read", "verify", "copy"]);
  assert.ok(messages.every(message => !message.includes(token)));
  messages.length = 0; await main(["--show"], dependencies); assert.deepEqual(messages, [token]);
  let copied = false;
  await assert.rejects(main(["--copy"], { ...dependencies, verify: async () => { throw new Error("mismatch"); }, copy: () => { copied = true; } }), /mismatch/);
  assert.equal(copied, false);
});

test("clipboard failures and invalid arguments cannot expose the credential", async () => {
  assert.throws(() => copyToken(token, { platform: "win32", spawnSync: () => ({ status: 1, stderr: token }) }), error => !error.message.includes(token));
  await assert.rejects(main(["--show", "--copy"]), /Use --copy or --show/);
});

test("Mac clipboard launcher finds its own folder and preserves helper failure", { skip: process.platform === "win32" && !fs.existsSync("C:/Program Files/Git/bin/bash.exe") }, t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-pairing-space ' "));
  t.after(() => { assert.equal(path.dirname(directory), os.tmpdir()); fs.rmSync(directory, { recursive: true, force: true }); });
  const launcher = path.join(directory, "Mac Copy Figlink Token.command");
  fs.copyFileSync(path.resolve(__dirname, "../../Mac Copy Figlink Token.command"), launcher);
  const home = path.join(directory, "home"); fs.mkdirSync(home);
  const bashEnv = path.join(directory, "qa-env");
  fs.writeFileSync(bashEnv, 'node() { if [ "$1" = "-e" ]; then return 0; fi; printf "helper|%s|%s\\n" "$1" "$2"; return "$QA_PAIRING_EXIT"; }\n');
  const bash = process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "/bin/bash";
  for (const exit of [0, 7]) {
    const result = spawnSync(bash, [launcher.replaceAll("\\", "/")], { cwd: os.tmpdir(), env: { ...process.env, HOME: home.replaceAll("\\", "/"), BASH_ENV: bashEnv.replaceAll("\\", "/"), QA_PAIRING_EXIT: String(exit) }, encoding: "utf8", timeout: 5000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, exit, result.stderr);
    assert.match(result.stdout, /helper\|agent-host\/pairing.js\|--copy/);
  }
});

test("Windows clipboard launcher preserves helper failure from a spaced installation path", { skip: process.platform !== "win32" }, t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-pairing-batch "));
  t.after(() => { assert.equal(path.dirname(directory), os.tmpdir()); fs.rmSync(directory, { recursive: true, force: true }); });
  const launcher = "Windows Copy Figlink Token.bat";
  fs.copyFileSync(path.resolve(__dirname, "../../", launcher), path.join(directory, launcher));
  fs.writeFileSync(path.join(directory, "node.cmd"), '@echo off\r\nif "%1"=="-e" exit /b 0\r\necho helper^|%1^|%2\r\nexit /b %QA_PAIRING_EXIT%\r\n');
  for (const exit of [0, 7]) {
    const result = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/c", launcher], { cwd: directory, input: "\r\n", env: { ...process.env, PATH: directory + ";" + path.join(process.env.SystemRoot, "System32"), QA_PAIRING_EXIT: String(exit) }, encoding: "utf8", timeout: 5000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, exit, result.stdout + result.stderr);
    assert.match(result.stdout, /helper\|agent-host\\pairing.js\|--copy/);
  }
});
