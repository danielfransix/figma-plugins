"use strict";
const C = { dim: "\x1b[2m", reset: "\x1b[0m", red: "\x1b[31m", green: "\x1b[32m", cyan: "\x1b[36m", yellow: "\x1b[33m" };
const tty = process.stdout.isTTY;
const paint = (c, s) => (tty ? C[c] + s + C.reset : s);

function ts() {
  return new Date().toTimeString().slice(0, 8);
}
function short(v, max) {
  let s;
  try { s = typeof v === "string" ? v : JSON.stringify(v); } catch { s = String(v); }
  if (s && s.length > max) s = s.slice(0, max) + "... (" + s.length + " chars)";
  return s;
}
// Strip base64 image payloads so the terminal stays readable.
function scrub(msg) {
  return JSON.stringify(msg, (k, v) => (k === "data" && typeof v === "string" && v.length > 200 ? "<" + v.length + " base64 chars>" : v));
}

const logger = {
  quiet: false,
  verbose: process.env.FIGLINK_DEBUG_LOGS === "1",
  line(color, tag, text) {
    if (logger.quiet) return;
    console.log(paint("dim", ts()) + " " + paint(color, tag) + " " + text);
  },
  info: (t) => logger.line("cyan", "[host]", t),
  warn: (t) => logger.line("yellow", "[warn]", t),
  error: (t) => logger.line("red", "[err ]", t),
  in: (msg) => { if (logger.verbose) logger.line("green", "[ in ]", short(scrub(msg), 600)); },
  out: (msg) => {
    if (logger.verbose) logger.line("cyan", "[out ]", short(scrub(msg), 600));
    else if (msg.type === "chat.event" && msg.event?.type === "error" && !msg.event.transient) logger.warn("Agent reported an error. Open its conversation to inspect the details.");
  },
  adapter: (id, text) => { if (logger.verbose) logger.line("dim", "[" + id + "]", short(String(text).replace(/\s+$/, ""), 1200)); },
};
module.exports = logger;
