'use strict';
// Parse Figma URLs into the identifiers Figlink needs.
//
//   https://www.figma.com/design/<fileKey>/<name>?node-id=1-2
//   https://www.figma.com/design/<fileKey>/branch/<branchKey>/<name>   → branchKey
//   https://www.figma.com/board/<key>/…   (FigJam)   /make/<key>   /slides/<key>   /proto/<key>   /file/<key>
//
// A branch is its own file for the plugin (figma.fileKey is the branch key), so the
// branch key is returned as fileKey.

const KINDS = new Set(['design', 'file', 'proto', 'board', 'make', 'slides', 'buzz', 'deck']);

function isFigmaHost(hostname) {
  const host = hostname.toLowerCase();
  return host === 'figma.com' || host.endsWith('.figma.com');
}

// "488-513" and "488%3A513" both mean 488:513. Instance ids such as
// "I5666-180910;1-10515" contain several dashes, so every dash is converted.
function normalizeNodeId(raw) {
  if (!raw) return null;
  let id = raw;
  try { id = decodeURIComponent(raw); } catch (_) { /* keep the raw value */ }
  return id.includes(':') ? id : id.replace(/-/g, ':');
}

function parseFigmaUrl(input) {
  const empty = { fileKey: null, nodeId: null, kind: null };
  let url;
  try { url = new URL(input); } catch (_) { return empty; }
  if (!isFigmaHost(url.hostname)) return empty;

  const parts = url.pathname.split('/').filter(Boolean);
  const idx = parts.findIndex((p) => KINDS.has(p));
  if (idx === -1 || !parts[idx + 1]) return empty;

  let fileKey = parts[idx + 1];
  if (parts[idx + 2] === 'branch' && parts[idx + 3]) fileKey = parts[idx + 3];

  return { fileKey, nodeId: normalizeNodeId(url.searchParams.get('node-id')), kind: parts[idx] };
}

module.exports = { parseFigmaUrl, normalizeNodeId, isFigmaHost };
