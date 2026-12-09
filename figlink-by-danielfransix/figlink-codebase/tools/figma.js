#!/usr/bin/env node
// Usage: node tools/figma.js [--file <fileKey|figmaUrl>] [--timeout <ms>] <command> [params-as-json]
// Examples:
//   node tools/figma.js ping
//   node tools/figma.js list_connected_files
//   node tools/figma.js parse_link https://figma.com/design/abc123/Name?node-id=488-513
//   node tools/figma.js --file abc123 get_nodes '{"nodeId":"488:513"}'
//   node tools/figma.js --file https://figma.com/design/abc123/Name get_local_styles
//   node tools/figma.js --timeout 120000 reset_instance_spacing

const { sendCommand, takeFlag, toFileKey, parseFigmaUrl } = require('./lib/client');

const args = process.argv.slice(2);

function fail(message) {
  console.error(JSON.stringify({ error: message }));
  process.exit(1);
}

// ─── parse_link — local command, no server needed ────────────────────────────

if (args[0] === 'parse_link') {
  if (!args[1]) {
    console.error('Usage: node tools/figma.js parse_link <figmaUrl>');
    process.exit(1);
  }
  const parsed = parseFigmaUrl(args[1]);
  if (!parsed.fileKey) fail('Could not parse a file key from that URL');
  console.log(JSON.stringify(parsed, null, 2));
  process.exit(0);
}

// ─── Arg parsing ─────────────────────────────────────────────────────────────

let fileKey = null;
let timeoutMs = 15000;
try {
  fileKey = toFileKey(takeFlag(args, '--file'));
  const timeout = takeFlag(args, '--timeout');
  if (timeout) {
    timeoutMs = Number(timeout);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('--timeout must be a number of milliseconds');
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

const command = args[0];
let params = {};
if (args[1]) {
  try {
    params = JSON.parse(args[1]);
  } catch (e) {
    console.error('Invalid JSON for params argument:', e.message);
    process.exit(1);
  }
}

if (!command) {
  console.error(`Usage: node tools/figma.js [--file <fileKey|figmaUrl>] [--timeout <ms>] <command> [params-json]

Special commands (no server needed):
  parse_link <url>         Parse a Figma URL into fileKey + nodeId
  list_connected_files     List all files with an active plugin connection`);
  process.exit(1);
}

// ─── Run ──────────────────────────────────────────────────────────────────────

sendCommand(command, params, {
  fileKey,
  timeoutMs,
  // The server injects the active prompt on a client's first message; print it before the result.
  onPrompt: (res) => {
    if (res.warning) process.stderr.write(`[Figlink] Warning: ${res.warning}\n\n`);
    else if (res.content) process.stdout.write(`\n--- Active Prompt: ${res.id} ---\n${res.content}\n--- End Prompt ---\n\n`);
  },
}).then((result) => {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}).catch((e) => fail(e.message));
