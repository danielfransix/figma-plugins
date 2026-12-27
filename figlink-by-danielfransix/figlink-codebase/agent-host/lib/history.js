"use strict";
// Shared helpers for chat.history: bounded file reading, caps and id validation.
const fs = require("fs");

const MAX_ITEMS = 200;
const MAX_TEXT = 8000;
const MAX_READ_BYTES = 50 * 1024 * 1024;

function capText(s) {
  s = typeof s === "string" ? s : s == null ? "" : String(s);
  return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s;
}

// A session id is a file name stem: no separators, no dots-only, no drive colons.
function validSessionId(id) {
  return typeof id === "string" && id.length > 0 && id.length <= 200 && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && !id.includes("..");
}

// Reads a JSONL file as parsed records. Files over MAX_READ_BYTES: only the tail is read.
async function readJsonl(file) {
  const fh = await fs.promises.open(file, "r");
  try {
    const { size } = await fh.stat();
    let start = 0;
    let truncated = false;
    if (size > MAX_READ_BYTES) { start = size - MAX_READ_BYTES; truncated = true; }
    const buf = Buffer.alloc(size - start);
    let off = 0;
    while (off < buf.length) {
      const { bytesRead } = await fh.read(buf, off, buf.length - off, start + off);
      if (!bytesRead) break;
      off += bytesRead;
    }
    let text = buf.toString("utf8", 0, off);
    if (truncated) { const nl = text.indexOf("\n"); text = nl >= 0 ? text.slice(nl + 1) : ""; }
    const records = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try { records.push(JSON.parse(line)); } catch {}
    }
    return { records, truncated };
  } finally {
    await fh.close();
  }
}

// Applies the item cap and flags truncation.
function finish(items, truncated) {
  if (items.length > MAX_ITEMS) { items = items.slice(items.length - MAX_ITEMS); truncated = true; }
  const out = { items };
  if (truncated) out.truncated = true;
  return out;
}

const PUBLIC_MESSAGE_CHANNELS = new Set(["final", "commentary", "final_answer"]);

function isPublicMessage(message) {
  // Older public message records have no channel/phase metadata. Explicit
  // analysis, reasoning and unrecognized channels must never enter history.
  return [message.channel, message.phase].every((value) => value == null || value === "" || PUBLIC_MESSAGE_CHANNELS.has(value));
}

module.exports = { isPublicMessage, MAX_ITEMS, MAX_TEXT, MAX_READ_BYTES, capText, validSessionId, readJsonl, finish };
