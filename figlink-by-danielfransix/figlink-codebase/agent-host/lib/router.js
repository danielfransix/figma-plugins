"use strict";
const log = require("./logger");
const folders = require("./folders");
const { createConversationService } = require("./conversation-service");
const HOST_VERSION = require("../package.json").version;

// Each authenticated socket owns only subscriptions. The context owns the
// shared service so reconnecting does not cancel turns or discard queues.
function createRouter(ws, ctx) {
  const service = ctx.conversations || (ctx.conversations = createConversationService(ctx));
  let closed = false;
  function send(msg) {
    if (closed || ws.readyState !== 1) return;
    log.out(msg);
    ws.send(JSON.stringify(msg));
  }
  const reply = (reqId, msg) => send(reqId === undefined ? msg : Object.assign({ reqId }, msg));
  const err = (reqId, message) => send(reqId === undefined ? { type: "error", message } : { type: "error", reqId, message });
  async function listSessions(adapterId, folder) {
    const a = ctx.getAdapter(adapterId);
    if (!a) return [];
    try { return (await a.listSessions(folder)) || []; } catch (e) { log.warn(adapterId + " listSessions: " + e.message); return []; }
  }

  // Figma comments (REST, token stays in the host). Auth problems come back as code FIGMA_AUTH.
  const AUTH_HELP = "Set FIGMA_TOKEN in figlink-codebase/.env to a Figma personal access token (scopes file_comments:read and file_comments:write), then try again.";
  async function commentsCall(m, fn) {
    let client = ctx.comments;
    try {
      if (!client) client = require("../../lib/figma-comments.js");
    } catch (e) {
      sendCommentsError(m.reqId, "COMMENTS_UNAVAILABLE", "Figma comments are not available in this host build.");
      return null;
    }
    if (!m.fileKey || typeof m.fileKey !== "string") { sendCommentsError(m.reqId, "BAD_REQUEST", "fileKey is required"); return null; }
    try {
      return { value: await fn(client) };
    } catch (e) {
      const auth = e && (e.code === "FIGMA_AUTH" || e.name === "FigmaAuthError");
      const msg = String((e && e.message) || e);
      log.warn("comments: " + msg);
      sendCommentsError(m.reqId, auth ? "FIGMA_AUTH" : "FIGMA_ERROR", auth && !/FIGMA_TOKEN/.test(msg) ? msg + " " + AUTH_HELP : msg);
      return null;
    }
  }
  function sendCommentsError(reqId, code, message) {
    send(reqId === undefined ? { type: "error", code, message } : { type: "error", reqId, code, message });
  }

  const handlers = {
    "folders.list"(m) {
      reply(m.reqId, { type: "folders", folders: ctx.config.folders });
    },
    async "folder.check"(m) {
      const r = folders.check(m.path);
      if (!r.ok) {
        const empty = {};
        for (const id of ctx.sessionAgents) empty[id] = [];
        return reply(m.reqId, { type: "folder.result", path: String(m.path || ""), ok: false, error: r.error, sessions: empty });
      }
      ctx.config.rememberFolder(r.path);
      const ids = ctx.sessionAgents;
      const lists = await Promise.all(ids.map((id) => listSessions(id, r.path)));
      const sessions = {};
      ids.forEach((id, i) => { sessions[id] = lists[i]; });
      reply(m.reqId, { type: "folder.result", path: r.path, ok: true, sessions });
    },
    async "file.pick"(m) {
      log.info("file.pick: opening file dialog" + (m.folder ? " in " + m.folder : ""));
      const r = (await ctx.files.pickFiles({ folder: typeof m.folder === "string" ? m.folder : undefined })) || { paths: [] };
      const out = { type: "file.picked", paths: r.paths || [] };
      if (r.cancelled) out.cancelled = true;
      if (r.error) out.error = r.error;
      log.info("file.pick: " + (r.error ? "error: " + r.error : r.cancelled ? "cancelled" : out.paths.length + " file(s): " + out.paths.join(", ")));
      reply(m.reqId, out);
    },
    "file.upload"(m) {
      let r;
      try {
        r = ctx.files.saveUpload({ name: m.name, data: m.data });
      } catch (e) {
        log.warn("file.upload rejected (" + m.name + "): " + e.message);
        return err(m.reqId, e.message);
      }
      log.info("file.upload: saved " + r.name + " (" + r.size + " bytes) to " + r.path);
      reply(m.reqId, { type: "file.uploaded", path: r.path, name: r.name, size: r.size });
    },
    "figma.token.status"(m) {
      let present = false;
      try {
        const get = ctx.getFigmaToken || require("../../lib/figma-token.js").getFigmaToken;
        present = !!get();
      } catch (e) { log.warn("figma.token.status: " + e.message); }
      reply(m.reqId, { type: "figma.token", reqId: m.reqId, present });
    },
    async "comments.list"(m) {
      const r = await commentsCall(m, (c) => c.listComments(m.fileKey));
      if (r) reply(m.reqId, { type: "comments.listed", reqId: m.reqId, comments: r.value });
    },
    async "comments.reply"(m) {
      if (!m.parentId || !m.message) return err(m.reqId, "parentId and message are required");
      const r = await commentsCall(m, (c) => c.addComment(m.fileKey, { message: String(m.message), parentId: m.parentId }));
      if (r) reply(m.reqId, { type: "comments.replied", reqId: m.reqId, comment: r.value });
    },
    async "models.list"(m) {
      const a = ctx.getAdapter(m.agent);
      if (!a) return reply(m.reqId, { type: "models", agent: m.agent, models: [] });
      let models = [];
      try { models = (await a.listModels()) || []; } catch (e) { log.warn(m.agent + " listModels: " + e.message); }
      reply(m.reqId, { type: "models", agent: m.agent, models });
    },
    async "chat.history"(m) {
      const a = ctx.getAdapter(m.agent);
      if (!a || typeof a.readHistory !== "function") return err(m.reqId, "This agent cannot replay session history");
      if (typeof m.sessionId !== "string" || !m.sessionId) return err(m.reqId, "sessionId is required");
      if (typeof m.folder !== "string" || !m.folder) return err(m.reqId, "folder is required");
      try {
        const r = await a.readHistory(m.folder, m.sessionId);
        const out = { type: "chat.history", reqId: m.reqId, items: (r && r.items) || [] };
        if (r && r.truncated) out.truncated = true;
        reply(m.reqId, out);
      } catch (e) {
        err(m.reqId, String((e && e.message) || e));
      }
    },
  };
  return {
    send,
    async helloOk() {
      const agents = await ctx.detectAll();
      send({ type: "hello.ok", hostVersion: HOST_VERSION, agents, folders: ctx.config.folders });
    },
    async handle(m) {
      if (service.handles(m.type)) return service.handle(m, send);
      const handler = handlers[m.type];
      if (!handler) return err(m.reqId, "Unknown message type: " + m.type);
      try { await handler(m); }
      catch (error) { log.error(m.type + " failed: " + error.message); err(m.reqId, error.message); }
    },
    closeAll() { closed = true; service.detach(send); },
  };
}
module.exports = { createRouter, HOST_VERSION };
