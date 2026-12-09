"use strict";
// Manual test: spends real Claude calls. Run: node test/claude.adapter.manual.js
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const adapter = require("../adapters/claude");

function png(r, g, b) {
  const w = 16, h = 16;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } }
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-claude-test-"));
let sessionId = null;
let failures = 0;
const check = (name, ok, extra) => { console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : "")); if (!ok) failures++; };

function turn(text, { attachments = [], onPermission, onQuestion, permissionMode = "manual", model = "haiku" } = {}) {
  const chat = adapter.createChat({ folder, sessionId, model, permissionMode, transport: "cli", log: (l) => process.env.VERBOSE && console.log("  log:", l) });
  const rec = { text: "", events: [], perms: [], questions: [] };
  chat.on("event", (e) => { rec.events.push(e); if (e.type === "text") rec.text += e.text + "\n"; });
  chat.on("session", (s) => { if (s.sessionId) sessionId = s.sessionId; rec.session = s; });
  chat.on("permission", (p) => { rec.perms.push(p); onPermission && onPermission(chat, p); });
  chat.on("question", (q) => { rec.questions.push(q); onQuestion && onQuestion(chat, q); });
  return chat.send({ text, attachments }).then(() => rec);
}

(async () => {
  try {
    console.log("detect", await adapter.detect());
    const models = await adapter.listModels();
    check("listModels", models.length === 4 && models[0].id === "fable", JSON.stringify(models.map((m) => m.id)));

    let r = await turn("Remember the secret word PINEAPPLE. Reply with just OK.");
    check("first turn", r.events.some((e) => e.type === "init") && r.events.some((e) => e.type === "done" && !e.isError), r.text.trim());
    check("usage", r.events.some((e) => e.type === "usage" && e.outputTokens > 0));

    r = await turn("What was the secret word? Answer with the word only.");
    check("resume memory", /pineapple/i.test(r.text), r.text.trim());

    r = await turn("Use the Write tool to create allowed.txt containing hello.", { onPermission: (c, p) => c.respondPermission(p.requestId, { allow: true }) });
    check("permission requested", r.perms.length > 0 && r.perms[0].tool === "Write", JSON.stringify(r.perms[0] && { tool: r.perms[0].tool, d: r.perms[0].description }));
    check("allow writes file", fs.existsSync(path.join(folder, "allowed.txt")));

    r = await turn("Use the Write tool to create denied.txt containing hello.", { onPermission: (c, p) => c.respondPermission(p.requestId, { allow: false, message: "User said no" }) });
    check("deny blocks file", !fs.existsSync(path.join(folder, "denied.txt")) && r.perms.length > 0, r.text.trim().slice(0, 120));
    check("tool_result error on deny", r.events.some((e) => e.type === "tool_result" && e.isError));

    r = await turn("Use the AskUserQuestion tool to ask me which colour I like, options Red and Blue, then tell me my answer", {
      onQuestion: (c, q) => c.respondQuestion(q.requestId, { [q.questions[0].question]: "Blue" }),
    });
    console.log("  question event:", JSON.stringify(r.questions[0]));
    check("question round trip", r.questions.length > 0 && /blue/i.test(r.text), r.text.trim().slice(0, 160));

    r = await turn("What single colour is this image? One word.", { attachments: [{ kind: "image", mime: "image/png", data: png(255, 0, 0) }, { kind: "node", id: "1:2", name: "Frame", type: "FRAME" }] });
    check("image attachment", /red/i.test(r.text), r.text.trim());

    const sessions = await adapter.listSessions(folder);
    check("listSessions", sessions.length === 1 && sessions[0].id === sessionId && !!sessions[0].title, JSON.stringify(sessions));
    const lower = folder.replace(/^([A-Z]):/, (m, d) => d.toLowerCase() + ":");
    check("listSessions case-insensitive", (await adapter.listSessions(lower)).length === 1);
  } catch (e) {
    console.error("ERROR", e);
    failures++;
  } finally {
    const enc = adapter._encodeFolder(folder).toLowerCase();
    const root = path.join(os.homedir(), ".claude", "projects");
    for (const n of fs.readdirSync(root)) if (n.toLowerCase() === enc) fs.rmSync(path.join(root, n), { recursive: true, force: true });
    fs.rmSync(folder, { recursive: true, force: true });
    console.log(failures ? `${failures} FAILED` : "ALL PASSED");
    process.exit(failures ? 1 : 0);
  }
})();
