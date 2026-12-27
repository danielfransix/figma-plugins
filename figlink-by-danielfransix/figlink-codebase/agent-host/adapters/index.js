"use strict";
const log = require("../lib/logger");

const cache = {};
function getAdapter(id) {
  if (id in cache) return cache[id];
  let a = null;
  try {
    if (id === "fake") a = require("./fake.js");
    else if (id === "claude") a = require("./claude.js");
    else if (id === "codex") a = require("./codex.js");
    else if (id === "antigravity") a = require("./antigravity.js");
  } catch (e) {
    if (e && e.code !== "MODULE_NOT_FOUND") log.error("adapter " + id + " failed to load: " + e.message);
    a = null;
  }
  if (a) cache[id] = a;
  return a;
}

async function detectAll() {
  const out = {};
  for (const id of ["claude", "codex", "antigravity"]) {
    const a = getAdapter(id);
    if (!a) { out[id] = { installed: false }; continue; }
    try { out[id] = await a.detect(); } catch { out[id] = { installed: false }; }
  }
  return out;
}
module.exports = { getAdapter, detectAll };
