"use strict";
const fs = require("fs");
const path = require("path");

function check(input) {
  if (typeof input !== "string") return { ok: false, error: "Path is required" };
  let p = input.trim();
  while (p.length >= 2 && /^["'`].*["'`]$/.test(p)) p = p.slice(1, -1).trim();
  if (!p) return { ok: false, error: "Path is empty" };
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) p = path.join(require("os").homedir(), p.slice(1));
  if (!path.isAbsolute(p)) return { ok: false, error: "Use an absolute path" };
  p = path.resolve(p);
  let st;
  try { st = fs.statSync(p); } catch { return { ok: false, error: "Folder not found: " + p }; }
  if (!st.isDirectory()) return { ok: false, error: "Not a folder: " + p };
  return { ok: true, path: p };
}
module.exports = { check };
