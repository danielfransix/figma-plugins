"use strict";
const path = require("node:path");
const fs = require("node:fs");
const INSTALL_ROOT = path.resolve(__dirname, "..", "..");
function resolveDataDir(options = {}) {
  const environment = process.env.FIGLINK_DATA_DIR;
  const selected = options.dataDir ?? options.stateDir ?? (environment?.trim() ? environment : path.join(INSTALL_ROOT, ".figlink-local"));
  if (typeof selected !== "string" || !selected.trim()) throw new Error("FigLink data directory must be a non-empty path");
  return path.resolve(INSTALL_ROOT, selected);
}
function ensureDataDir(options = {}) {
  const selected = resolveDataDir(options);
  fs.mkdirSync(selected, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(selected);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("FigLink data directory must be a real directory, not a symbolic link");
  // Canonicalize ancestor aliases (for example /var on macOS), so every module
  // and lock uses one directory identity without rejecting ordinary OS layouts.
  return fs.realpathSync(selected);
}
function assertRegularFile(file) {
  let stat;
  try { stat = fs.lstatSync(file); }
  catch (error) { if (error.code === "ENOENT") return; throw error; }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`FigLink refuses a non-regular file: ${file}`);
}
module.exports = { INSTALL_ROOT, resolveDataDir, ensureDataDir, assertRegularFile };
