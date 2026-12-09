"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

// Run the real readers against fixture homes, without reading or changing the user's
// agent history, environment variables, or invoking either CLI.
function fixtureAdapter(name, home) {
  const filename = path.resolve(__dirname, "../adapters", name + ".js");
  const adapterRequire = createRequire(filename);
  const context = {
    module: { exports: {} },
    require: (id) => id === "os" || id === "node:os"
      ? { ...os, homedir: () => home }
      : adapterRequire(id),
    process: { env: {}, platform: process.platform },
    Buffer, console, setTimeout, clearTimeout,
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), context, { filename });
  return context.module.exports;
}

function fixtureHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-session-fixtures-"));
  t.after(() => {
    const resolved = path.resolve(home);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith("figlink-session-fixtures-"));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return home;
}

function writeLines(file, records) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, records.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

test("Claude discovers persisted sessions for the selected folder and retains native IDs", async (t) => {
  const home = fixtureHome(t);
  const adapter = fixtureAdapter("claude", home);
  const folder = path.join(home, "project");
  const dir = path.join(home, ".claude", "projects", adapter._encodeFolder(folder));
  writeLines(path.join(dir, "native-claude-id.jsonl"), [
    { type: "user", message: { content: "Inspect the selected frame" } },
    { type: "custom-title", customTitle: "Frame review" },
  ]);
  writeLines(path.join(dir, "empty-session.jsonl"), [{ type: "system" }]);
  const sessions = await adapter.listSessions(folder);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].id, "native-claude-id");
  assert.equal(sessions[0].title, "Frame review");
  const args = adapter._buildArgs({ folder }, sessions[0].id);
  assert.equal(args[args.indexOf("--resume") + 1], sessions[0].id);
  assert.equal((await adapter.listSessions(path.join(home, "other-project"))).length, 0);
});

test("Codex discovers persisted sessions, filters folders and retains native resume IDs", async (t) => {
  const home = fixtureHome(t);
  const adapter = fixtureAdapter("codex", home);
  const folder = path.join(home, "project");
  const dir = path.join(home, ".codex", "sessions", "2026", "12", "09");
  const id = "11111111-2222-4333-8444-555555555555";
  writeLines(path.join(dir, `rollout-fixture-${id}.jsonl`), [
    { type: "session_meta", payload: { id, cwd: folder } },
    { type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", content: [{ text: "<figlink_instructions>Internal instructions</figlink_instructions>\n\nInspect the selected frame" }] } } },
  ]);
  writeLines(path.join(dir, "rollout-other.jsonl"), [
    { type: "session_meta", payload: { id: "other", cwd: path.join(home, "other-project") } },
  ]);
  const sessions = await adapter.listSessions(folder);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].id, id);
  assert.equal(sessions[0].title, "Inspect the selected frame");
  const args = adapter._buildExecArgs({ folder }, sessions[0].id, []);
  assert.equal(args[1], "resume");
  assert.ok(args.includes(id));
  assert.ok(!args.includes("-C"));
});

test("Codex titles support native user_message and response_item rollout records", async (t) => {
  const home = fixtureHome(t);
  const adapter = fixtureAdapter("codex", home);
  const folder = path.join(home, "project");
  const dir = path.join(home, ".codex", "sessions", "2026", "12", "09");
  const prompt = "<figlink_instructions>Internal instructions</figlink_instructions>\n\nReview button spacing";
  const formats = [
    { type: "event_msg", payload: { type: "user_message", message: prompt } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: prompt }] } },
  ];
  formats.forEach((record, index) => writeLines(path.join(dir, `rollout-format-${index}.jsonl`), [
    { type: "session_meta", payload: { id: `native-format-${index}`, cwd: folder } },
    { type: "response_item", payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "Not a session title" }] } },
    { type: "event_msg", payload: { type: "user_message", message: "" } },
    record,
  ]));
  const sessions = await adapter.listSessions(folder);
  assert.equal(sessions.length, 2);
  for (const session of sessions) assert.equal(session.title, "Review button spacing");
});
