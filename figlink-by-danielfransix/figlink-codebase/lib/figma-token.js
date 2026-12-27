'use strict';
// Figma personal access token: stored in figlink-codebase/.env, never logged.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { Writable } = require('stream');

const ROOT = path.join(__dirname, '..');
// FIGLINK_ENV_FILE lets tests point at a temp file.
const envPath = () => process.env.FIGLINK_ENV_FILE || path.join(ROOT, '.env');

let loaded = false;

function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    let v = line.slice(i + 1).trim();
    if (/^(".*"|'.*')$/.test(v)) v = v.slice(1, -1);
    out[line.slice(0, i).trim()] = v;
  }
  return out;
}

function loadEnv() {
  loaded = true;
  let text;
  try { text = fs.readFileSync(envPath(), 'utf8'); } catch (_) { return; }
  const vars = parseEnv(text);
  for (const k of Object.keys(vars)) if (process.env[k] === undefined) process.env[k] = vars[k];
}

function getFigmaToken() {
  if (!loaded) loadEnv();
  return process.env.FIGMA_TOKEN || undefined;
}

async function validateFigmaToken(token, fetchImpl = fetch) {
  try {
    const res = await fetchImpl('https://api.figma.com/v1/me', { headers: { 'X-Figma-Token': token }, signal: AbortSignal.timeout(5000) });
    if (res.status === 200 || res.ok) {
      const me = await res.json().catch(() => ({}));
      return { ok: true, handle: me.handle, email: me.email };
    }
    return { ok: false, status: res.status, message: res.status === 401 || res.status === 403 ? 'Figma rejected this token (invalid, expired or revoked).' : `Figma answered HTTP ${res.status}.` };
  } catch (e) {
    return { ok: false, status: 0, message: `Could not reach Figma: ${e.message}` };
  }
}

function saveFigmaToken(token) {
  const file = envPath();
  let lines = [];
  try { lines = fs.readFileSync(file, 'utf8').split(/\r?\n/); } catch (_) {}
  const entry = `FIGMA_TOKEN=${token}`;
  const idx = lines.findIndex((l) => /^\s*FIGMA_TOKEN\s*=/.test(l));
  if (idx >= 0) lines[idx] = entry;
  else {
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    lines.push(entry);
  }
  fs.writeFileSync(file, lines.join('\n').replace(/\n*$/, '\n'), { mode: 0o600 }); // mode applies only when the file is created
  process.env.FIGMA_TOKEN = token;
}

function promptHidden(question) {
  if (!process.stdin.isTTY) return Promise.resolve(null);
  return new Promise((resolve) => {
    let muted = false;
    const out = new Writable({ write(chunk, _enc, cb) { if (!muted) process.stdout.write(chunk); cb(); } });
    const rl = readline.createInterface({ input: process.stdin, output: out, terminal: true });
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer.trim()); });
    muted = true;
  });
}

function createEnvFromTemplate() {
  const file = envPath();
  if (fs.existsSync(file)) return;
  const tpl = path.join(ROOT, '.env.example');
  try { fs.copyFileSync(tpl, file); } catch (_) { try { fs.writeFileSync(file, 'FIGMA_TOKEN=\n'); } catch (__) {} }
}

const HELP = [
  '  Figlink can read and write Figma comments with a personal access token.',
  '  Create one in Figma: Settings > Security > Personal access tokens.',
  '  Scopes needed: file_comments:read, file_comments:write, file_content:read.',
  '  The token is stored in figlink-codebase/.env (git-ignored). Press Enter to skip.',
].join('\n');

// Ask (up to 3 times) until a token validates and is saved. Returns 'saved' | 'skipped' | 'none'.
async function askForToken(fetchImpl) {
  for (let i = 0; i < 3; i++) {
    const answer = await promptHidden('  Paste your Figma token (input hidden): ');
    if (answer === null) return 'none';
    if (!answer) return 'skipped';
    const v = await validateFigmaToken(answer, fetchImpl);
    if (v.ok) {
      saveFigmaToken(answer);
      console.log(`  Figma token saved${v.handle ? ` for ${v.handle}` : ''}.`);
      return 'saved';
    }
    console.log(`  ${v.message}`);
  }
  return 'skipped';
}

function skipNote() {
  console.log('  Skipped. Figlink still works; only the comment actions are off until a token is set in figlink-codebase/.env.');
}

async function ensureFigmaToken({ interactive = true, fetchImpl } = {}) {
  const token = getFigmaToken();
  if (token) {
    const v = await validateFigmaToken(token, fetchImpl);
    if (v.ok) return { ok: true };
    if (v.status === 0) { console.log('  Could not reach Figma to check the saved token; keeping it.'); return { ok: false }; }
    if (!interactive || !process.stdin.isTTY) return { ok: false };
    console.log(`  Saved Figma token problem: ${v.message}`);
  } else if (!interactive || !process.stdin.isTTY) {
    return { ok: false };
  } else {
    createEnvFromTemplate();
    console.log(HELP);
  }
  const r = await askForToken(fetchImpl);
  if (r === 'saved') return { ok: true };
  if (r === 'skipped') skipNote();
  return { ok: false, skipped: r === 'skipped' };
}

let pending = null;
function replaceFigmaToken(reason, { fetchImpl } = {}) {
  if (!process.stdin.isTTY) return Promise.resolve(false);
  if (!pending) {
    pending = (async () => {
      console.log(`  Figma REST API: ${reason}. Paste a replacement token (Enter to skip).`);
      const r = await askForToken(fetchImpl);
      if (r === 'skipped') skipNote();
      return r === 'saved';
    })().finally(() => { pending = null; });
  }
  return pending;
}

module.exports = { envPath, loadEnv, getFigmaToken, validateFigmaToken, saveFigmaToken, promptHidden, ensureFigmaToken, replaceFigmaToken };
