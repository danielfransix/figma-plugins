"use strict";
// Manual test for adapters/codex.js. Uses the real Codex CLI (costs a few small calls).
// Run: node agent-host/test/codex.adapter.manual.js
// Cleans up the sessions it created (matched by its temp folder cwd) and the temp folder.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert");
const adapter = require("../adapters/codex");

// 64x64 solid red PNG
const RED_PNG = (() => {
  const zlib = require("node:zlib");
  const crc = (buf) => { let c, crcv = ~0; for (const b of buf) { c = (crcv ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcv = (crcv >>> 8) ^ c; } return ~crcv >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const w = 64, h = 64, ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(w).fill(Buffer.from([255, 0, 0])))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk("IEND", Buffer.alloc(0))]);
})();

async function turn(chat, msg) {
  const events = [];
  chat.on("event", (e) => events.push(e));
  await chat.send(msg);
  chat.removeAllListeners("event");
  return events;
}
const text = (ev) => ev.filter((e) => e.type === "text").map((e) => e.text).join("\n");

(async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-codex-test-"));
  fs.writeFileSync(path.join(folder, "note.txt"), "hello from note");
  const log = (l) => console.log("  log>", l.slice(0, 140));
  try {
    console.log("detect:", await adapter.detect());
    const models = await adapter.listModels();
    console.log("models:", models.map((m) => `${m.id}[${(m.efforts || []).join("/")}]`).join(", "));
    assert(models.length && models[0].efforts.length);
    const t0 = Date.now(); await adapter.listModels(); assert(Date.now() - t0 < 50, "cache");

    const base = { folder, model: models.find((m) => m.efforts.includes("low")).id, effort: "low", permissionMode: "manual", transport: "cli", log };
    const sysPath = path.join(folder, "sys.md");
    fs.writeFileSync(sysPath, "You are in a test. Keep answers very short.");

    // 1. first turn (tool use, sandbox read-only)
    let chat = adapter.createChat({ ...base, sessionId: null, systemPromptPath: sysPath });
    let session = null; chat.on("session", (s) => (session = s));
    let ev = await turn(chat, { text: "Read note.txt with a shell command and then remember the secret word MANGO. Reply briefly.", attachments: [{ kind: "node", id: "1:2", name: "Frame", type: "FRAME", width: 100, height: 50 }] });
    console.log("turn1 types:", ev.map((e) => e.type).join(","));
    assert(session && session.sessionId, "session event");
    assert(ev.some((e) => e.type === "tool_use") && ev.some((e) => e.type === "tool_result"));
    assert(ev.some((e) => e.type === "done" && !e.isError), "done");
    console.log("turn1 text:", text(ev));

    // 2. resume in a new Chat object (memory)
    const chat2 = adapter.createChat({ ...base, sessionId: session.sessionId });
    ev = await turn(chat2, { text: "What was the secret word? One word.", attachments: [] });
    console.log("turn2 text:", text(ev));
    assert(/mango/i.test(text(ev)), "memory");

    // 3. image attachment on resume
    ev = await turn(chat2, { text: "What is the dominant colour of the attached image? One word.", attachments: [{ kind: "image", mime: "image/png", data: RED_PNG.toString("base64") }] });
    console.log("turn3 text:", text(ev));
    assert(/red/i.test(text(ev)), "image");

    // 4. session list
    const sessions = await adapter.listSessions(folder.toUpperCase().replace(/\\/g, "/"));
    console.log("sessions:", sessions);
    assert(sessions.length === 1 && sessions[0].id === session.sessionId && /^Read note\.txt/.test(sessions[0].title));

    // 5. abort
    const chat3 = adapter.createChat({ ...base, sessionId: null });
    const p = chat3.send({ text: "Count from 1 to 500 slowly using a shell loop with sleeps.", attachments: [] });
    const evs = []; chat3.on("event", (e) => evs.push(e));
    setTimeout(() => chat3.abort(), 6000);
    await p;
    console.log("abort events:", evs.map((e) => e.type).join(","));
    assert(evs.some((e) => e.type === "done"));
    console.log("ALL OK");
  } catch (e) {
    console.error("FAILED", e);
    process.exitCode = 1;
  } finally {
    // delete sessions created by this test
    const root = path.join(os.homedir(), ".codex", "sessions");
    const want = folder.replace(/\\/g, "/").toLowerCase();
    const walk = (d) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name); if (n.isDirectory()) walk(p); else if (n.name.endsWith(".jsonl")) { const head = fs.readFileSync(p, "utf8").slice(0, 40000); const m = head.match(/"cwd":"((?:[^"\\]|\\.)*)"/); if (m && JSON.parse(`"${m[1]}"`).replace(/\\/g, "/").toLowerCase() === want) { fs.rmSync(p); console.log("deleted session", n.name); } } } };
    try { walk(root); } catch {}
    fs.rmSync(folder, { recursive: true, force: true });
  }
})();
