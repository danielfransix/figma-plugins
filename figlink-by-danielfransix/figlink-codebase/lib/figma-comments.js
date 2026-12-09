'use strict';
// Figma comments through the REST API (the Plugin API has no comments support).
// Needs a personal access token with file_comments:read / file_comments:write
// (FIGMA_TOKEN in figlink-codebase/.env, managed by lib/figma-token.js).
// REST cannot edit comment text: delete and add again, or reply.
// Deleting only works on comments the token owner wrote.

const { parseFigmaUrl } = require('../tools/lib/figma-url.js');

const API = 'https://api.figma.com';
const AUTH_HELP = 'Set FIGMA_TOKEN in figlink-codebase/.env to a Figma personal access token with the scopes file_comments:read and file_comments:write.';

class FigmaAuthError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'FigmaAuthError';
    this.code = 'FIGMA_AUTH';
    this.status = status;
  }
}

// Accepts a file key or a figma.com URL and returns the file key.
function toFileKey(input) {
  if (!input || typeof input !== 'string') throw new Error('fileKey is required (a Figma file key or a figma.com URL)');
  if (/^https?:\/\//i.test(input)) {
    const { fileKey } = parseFigmaUrl(input);
    if (!fileKey) throw new Error('Could not read a file key from that URL');
    return fileKey;
  }
  const key = input.trim();
  if (/^fl_/i.test(key)) throw new Error("That is Figlink's internal file id, not a Figma file key. Use the key from the file's figma.com URL.");
  if (!/^[A-Za-z0-9_-]+$/.test(key)) throw new Error("That is not a Figma file key. Use the key from the file's figma.com URL.");
  return key;
}

function normalizeComment(c) {
  const meta = c.client_meta || {};
  return {
    id: c.id,
    parentId: c.parent_id || null,
    author: { handle: c.user && c.user.handle, id: c.user && c.user.id },
    message: c.message,
    createdAt: c.created_at,
    resolvedAt: c.resolved_at || null,
    nodeId: meta.node_id || null, // Vector pins have no node; FrameOffset pins do
  };
}

function createClient(opts = {}) {
  const fetchImpl = opts.fetchImpl || ((...a) => fetch(...a));
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const lazy = () => require('./figma-token.js');
  const getToken = opts.getToken || (() => lazy().getFigmaToken());
  const replaceToken = opts.replaceToken || ((reason) => lazy().replaceFigmaToken(reason));

  async function request(method, path, body) {
    let token = await getToken();
    if (!token) throw new FigmaAuthError(`No Figma token. ${AUTH_HELP}`, 401);
    let replaced = false;
    let rateRetried = false;
    for (;;) {
      const res = await fetchImpl(API + path, {
        method,
        headers: { 'X-Figma-Token': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      const reason = String(data.err || data.message || data.error || `HTTP ${res.status}`).split(token).join('[token]');
      if (res.status === 401 || res.status === 403) {
        if (!replaced) {
          replaced = true;
          const ok = await replaceToken(`Figma rejected the token (${res.status}: ${reason}).`);
          if (ok) {
            token = await getToken();
            if (token) continue;
          }
        }
        throw new FigmaAuthError(`Figma rejected the token (${res.status}: ${reason}). ${AUTH_HELP}`, res.status);
      }
      if (res.status === 429 && !rateRetried) {
        rateRetried = true;
        const wait = Number(res.headers && res.headers.get && res.headers.get('retry-after'));
        await sleep(Math.min(Number.isFinite(wait) && wait > 0 ? wait : 1, 5) * 1000);
        continue;
      }
      throw new Error(`Figma API error ${res.status}: ${reason}`);
    }
  }

  return {
    async listComments(fileKey, { asMd } = {}) {
      const key = toFileKey(fileKey);
      const data = await request('GET', `/v1/files/${encodeURIComponent(key)}/comments${asMd ? '?as_md=true' : ''}`);
      const flat = (data.comments || []).map(normalizeComment);
      const threads = flat.filter((c) => !c.parentId).map((c) => ({ ...c, replies: [] }));
      const byId = new Map(threads.map((t) => [t.id, t]));
      for (const c of flat) {
        const parent = c.parentId && byId.get(c.parentId);
        if (parent) parent.replies.push({ id: c.id, author: c.author, message: c.message, createdAt: c.createdAt });
      }
      return threads;
    },

    async addComment(fileKey, { message, nodeId, x, y, parentId } = {}) {
      if (!message) throw new Error('message is required');
      const body = { message };
      if (parentId) body.comment_id = parentId;
      else if (nodeId) body.client_meta = { node_id: nodeId, node_offset: { x: x || 0, y: y || 0 } };
      const c = await request('POST', `/v1/files/${encodeURIComponent(toFileKey(fileKey))}/comments`, body);
      return normalizeComment(c);
    },

    async deleteComment(fileKey, commentId) {
      if (!commentId) throw new Error('commentId is required');
      await request('DELETE', `/v1/files/${encodeURIComponent(toFileKey(fileKey))}/comments/${encodeURIComponent(commentId)}`);
      return { deleted: commentId };
    },
  };
}

const def = createClient();

module.exports = {
  FigmaAuthError, createClient, toFileKey,
  listComments: def.listComments, addComment: def.addComment, deleteComment: def.deleteComment,
};
