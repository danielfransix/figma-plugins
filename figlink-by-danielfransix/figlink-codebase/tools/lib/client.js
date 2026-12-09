'use strict';
// One-shot client for the Figlink link server, shared by every CLI tool.

const WebSocket = require('../../link-server/node_modules/ws');
const { randomUUID } = require('crypto');
const { parseFigmaUrl } = require('./figma-url');

const DEFAULT_URL = process.env.FIGLINK_URL || 'ws://localhost:9001';

// Sends one command and resolves with its result.
//   fileKey    which connected file to target (omit when only one file is open)
//   timeoutMs  how long to wait for the plugin
//   onPrompt   called with the active prompt the server injects on a client's first message
function sendCommand(command, params = {}, { fileKey = null, timeoutMs = 15000, url = DEFAULT_URL, onPrompt } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const id = randomUUID();
    let done = false;

    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch (_) {}
      fn(value);
    };
    const timer = setTimeout(
      () => finish(reject, new Error(`Timeout on command "${command}" — is the Figlink server running and the plugin connected?`)),
      timeoutMs,
    );

    ws.on('open', () => {
      const msg = { id, command, params };
      if (fileKey) msg.fileKey = fileKey;
      ws.send(JSON.stringify(msg));
    });

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch (_) { return finish(reject, new Error('Malformed JSON from Figlink server')); }
      if (msg.type === 'active_prompt') { if (onPrompt) onPrompt(msg); return; }
      if (msg.id !== id) return;
      if (msg.error) finish(reject, new Error(msg.error));
      else finish(resolve, msg.result);
    });

    ws.on('error', (e) => finish(reject, e));
    ws.on('close', () => finish(reject, new Error('Figlink server closed the connection before answering')));
  });
}

// Removes `--name <value>` from argv (in place) and returns the value, or null.
function takeFlag(argv, name) {
  const i = argv.indexOf(name);
  if (i === -1) return null;
  const value = argv[i + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  argv.splice(i, 2);
  return value;
}

// Accepts a raw file key or any Figma URL and returns the file key.
function toFileKey(value) {
  if (!value) return null;
  return parseFigmaUrl(value).fileKey || value;
}

module.exports = { sendCommand, takeFlag, toFileKey, parseFigmaUrl, DEFAULT_URL };
