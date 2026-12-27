"use strict";
const http = require("http");
const path = require("path");
const { createFiles } = require("./lib/files");
const { WebSocketServer } = require("ws");
const config = require("./lib/config");
const auth = require("./lib/auth");
const log = require("./lib/logger");
const { createRouter } = require("./lib/router");
const { createStore } = require("./lib/conversation-store");
const { createConversationService } = require("./lib/conversation-service");
const adapters = require("./adapters");
const { installDevReload } = require("./lib/dev-reload");

// opts: { port, dataDir, stateDir (legacy alias), enableFake, quiet }
function createServer(opts = {}) {
  const cfg = config.load({ dataDir: opts.dataDir, stateDir: opts.stateDir });
  const store = createStore({ dataDir: cfg.dataDir });
  const port = opts.port !== undefined ? opts.port : Number(process.env.FIGLINK_AGENT_PORT) || 9002;
  if (opts.quiet) log.quiet = true;
  const ctx = {
    config: cfg,
    store,
    dataDir: cfg.dataDir,
    log,
    getAdapter: adapters.getAdapter,
    detectAll: adapters.detectAll,
    sessionAgents: opts.enableFake ? ["claude", "codex", "antigravity", "fake"] : ["claude", "codex", "antigravity"],
    comments: opts.comments || null, // test stub for lib/figma-comments.js
    getFigmaToken: opts.getFigmaToken || null, // test stub for lib/figma-token.js
    files: opts.files || createFiles({ stateDir: path.dirname(cfg.file) }),
  };
  // Conversation artifacts have references and export lifetime. Age alone is
  // not evidence that an upload is disposable; explicit retention is separate.
  ctx.conversations = createConversationService(ctx);
  let activeRequests = 0;
  let reloading = false;

  const httpServer = http.createServer((req, res) => {
    res.writeHead(404);
    res.end();
  });
  const wss = new WebSocketServer({
    server: httpServer,
    verifyClient: (info, cb) => {
      const origin = info.origin || info.req.headers.origin;
      if (auth.originAllowed(origin)) return cb(true);
      log.warn("rejected connection from origin " + origin);
      cb(false, 403, "Forbidden origin");
    },
  });

  wss.on("connection", (ws, req) => {
    log.info("client connected from " + req.socket.remoteAddress);
    let router = null;
    let authed = false;
    let badHellos = 0;

    ws.on("message", (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { m = null; }
      if (!m || typeof m !== "object" || typeof m.type !== "string") {
        if (!authed) return ws.close(1008, "Invalid message");
        return router.send({ type: "error", message: "Invalid message" });
      }
      if (!authed) {
        if (m.type !== "hello") { log.warn("message before hello, closing"); return ws.close(1008, "Hello required"); }
        if (!auth.tokenMatches(m.token, cfg.token)) {
          badHellos++;
          log.warn("bad token (" + badHellos + "/" + auth.MAX_BAD_HELLOS + ")");
          ws.send(JSON.stringify({ type: "hello.error", reason: "Invalid token" }));
          if (badHellos >= auth.MAX_BAD_HELLOS) ws.close(1008, "Too many bad hellos");
          return;
        }
        authed = true;
        router = createRouter(ws, ctx);
        log.in({ type: "hello", client: m.client, version: m.version });
        router.helloOk();
        return;
      }
      log.in(m);
      if (reloading) return router.send({ type: "error", reqId: m.reqId, code: "HOST_CLOSING", message: "The host is applying an update. Reconnect and try again." });
      if (m.type === "hello") return router.helloOk();
      activeRequests++;
      void router.handle(m).catch((error) => {
        log.error("request failed: " + error.message);
        router.send({ type: "error", reqId: m.reqId, message: error.message });
      }).finally(() => { activeRequests--; });
    });
    ws.on("close", () => {
      log.info("client disconnected");
      if (router) router.closeAll();
    });
    ws.on("error", (e) => log.warn("socket error: " + e.message));
  });

  return new Promise((resolve, reject) => {
    httpServer.once("error", (error) => { ctx.conversations.close(); store.close(); reject(error); });
    httpServer.listen(port, "127.0.0.1", () => {
      const actual = httpServer.address().port;
      resolve({
        port: actual,
        token: cfg.token,
        config: cfg,
        dataDir: cfg.dataDir,
        prepareReload() {
          if (reloading || activeRequests || !ctx.conversations.prepareReload()) return false;
          reloading = true;
          return true;
        },
        close() {
          ctx.conversations.close();
          for (const c of wss.clients) c.terminate();
          return new Promise((r, rejectClose) => wss.close(() => httpServer.close(() => {
            try { store.close(); r(); } catch (error) { rejectClose(error); }
          })));
        },
      });
    });
  });
}

function banner(h) {
  const line = "=".repeat(60);
  console.log("\n" + line);
  console.log("  Figlink agent host");
  console.log(line);
  console.log("  Listening on  ws://127.0.0.1:" + h.port);
  console.log("  Pairing token " + h.token);
  console.log("");
  console.log("  In Figma: open Figlink, go to the Chat tab, paste the token");
  console.log("  into the pairing field and press Connect.");
  console.log("  Token file: " + h.config.file);
  console.log('  Copy the existing token from another terminal (no restart):');
  console.log('  node "' + path.join(__dirname, 'pairing.js') + '" --copy');
  console.log("  One host token pairs both Figma Desktop and Figma Beta.");
  console.log("  Connection notices and errors appear below. Ctrl+C to stop.");
  console.log("  For detailed protocol logs, launch with FIGLINK_DEBUG_LOGS=1.");
  console.log(line + "\n");
}

module.exports = { createServer };

if (require.main === module) {
  createServer().then(host => {
    banner(host);
    if (process.send) installDevReload({ prepareReload: () => host.prepareReload(), close: () => host.close() });
  }).catch((e) => {
    console.error(e.code === "EADDRINUSE" ? "Port already in use. Set FIGLINK_AGENT_PORT to another port." : e.message);
    process.exit(1);
  });
}
