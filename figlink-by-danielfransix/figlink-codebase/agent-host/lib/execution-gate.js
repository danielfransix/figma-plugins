"use strict";
// One turn's capability-scoped gate. Admission and pause happen on the same
// event loop, before anything is forwarded to Figma, so there is no kill race.
const http = require("node:http");
const https = require("node:https");
const crypto = require("node:crypto");
const WebSocket = require("ws");

const SUPERSEDED = "STEER_SUPERSEDED: This instruction was superseded. Do not retry this call; wait for the user's new instruction.";
const unknown = () => Object.assign(new Error("A FigLink operation disconnected before its result was confirmed. Review the outcome before continuing."), { code: "EXECUTION_OUTCOME_UNKNOWN" });
function endToEndHeaders(source) {
  const headers = { ...source };
  const nominated = String(headers.connection || "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  for (const name of [...nominated, "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]) delete headers[name];
  return headers;
}
function unknownOutcome(message) {
  const marked = value => value && typeof value === "object" && (value.outcomeUnknown === true || value.code === "EXECUTION_OUTCOME_UNKNOWN");
  if (marked(message) || marked(message?._meta) || marked(message?.structuredContent) || marked(message?.error) || marked(message?.error?.data)) return true;
  const result = message?.result;
  if (marked(result) || marked(result?._meta) || marked(result?.structuredContent)) return true;
  // Older installed relays/bridges did not include machine-readable metadata.
  // Restrict this compatibility check to their exact transport-error phrases;
  // normal tool validation errors (and successful text mentioning timeouts)
  // remain confirmed outcomes.
  const legacy = value => {
    if (typeof value !== "string") return false;
    const text = value.replace(/^Error:\s*/i, "").trim();
    return /^Request timed out\s*[-—–]\s*plugin did not respond in time\.?$/i.test(text)
      || /^Figma plugin disconnected:/i.test(text)
      || /^Command "[^"]+" timed out after \d+ms$/i.test(text)
      || /^Figlink connection closed$/i.test(text);
  };
  if (legacy(message?.error) || legacy(message?.error?.message)) return true;
  return result?.isError === true && Array.isArray(result.content) && result.content.some(item => item?.type === "text" && legacy(item.text));
}

async function createExecutionGate(options = {}) {
  const upstreamWsUrl = options.upstreamWsUrl || process.env.FIGLINK_URL || "ws://127.0.0.1:9001";
  const upstreamMcpUrl = new URL(options.upstreamMcpUrl || process.env.FIGLINK_MCP_URL || "http://127.0.0.1:39399/");
  if (!["http:", "https:"].includes(upstreamMcpUrl.protocol)) throw new Error("Unsupported MCP upstream protocol");
  const maxBody = options.maxBodyBytes || 16 * 1024 * 1024;
  const key = crypto.randomBytes(24).toString("hex");
  const wsPath = `/${key}/ws`, mcpPath = `/${key}/mcp`;
  let paused = false, closed = false, active = 0, uncertainty = null, closePromise;
  const waiters = new Set(), peers = new Set(), requests = new Set(), sockets = new Set();
  const mcpSessions = new Map();
  const cleanupTimeoutMs = Math.max(1, Math.min(options.cleanupTimeoutMs || 500, 2000));
  function sessionHeaders(previous, requestHeaders, protocolVersion) {
    const headers = { ...previous };
    for (const name of ["authorization", "x-figlink-token", "mcp-protocol-version"]) {
      if (typeof requestHeaders[name] === "string") headers[name] = requestHeaders[name];
    }
    if (!headers["mcp-protocol-version"] && typeof protocolVersion === "string") headers["mcp-protocol-version"] = protocolVersion;
    return headers;
  }
  async function cleanupMcpSessions() {
    const pendingSessions = [...mcpSessions]; mcpSessions.clear();
    const deadline = Date.now() + cleanupTimeoutMs;
    const transport = upstreamMcpUrl.protocol === "https:" ? https : http;
    // Bound both total teardown time and concurrent sockets. Session DELETE is
    // best-effort transport cleanup, never a tool retry or an operation result.
    await Promise.all(Array.from({ length: Math.min(4, pendingSessions.length) }, async () => {
      while (pendingSessions.length && Date.now() < deadline) {
        const [sessionId, headers] = pendingSessions.shift();
        await new Promise(resolve => {
          let request, timer, finished = false;
          const done = () => { if (finished) return; finished = true; clearTimeout(timer); resolve(); };
          try {
            request = transport.request(upstreamMcpUrl, { method: "DELETE", headers: { ...headers, "mcp-session-id": sessionId } }, response => {
              response.resume(); response.once("end", done); response.once("aborted", done); response.once("error", done);
            });
            request.once("error", done);
            timer = setTimeout(() => { request.destroy(); done(); }, Math.max(1, deadline - Date.now()));
            request.end();
          } catch { done(); }
        });
      }
    }));
  }
  function settle() {
    if (active && !uncertainty) return;
    for (const waiter of waiters) uncertainty ? waiter.reject(uncertainty) : waiter.resolve();
    waiters.clear();
  }
  function markUnknown() { uncertainty ||= unknown(); paused = true; settle(); }
  function reserve(count = 1) {
    if (paused || closed) return null;
    active += count;
    let finished = false;
    return (confirmed) => {
      if (finished) return;
      finished = true; active -= count;
      if (!confirmed) markUnknown();
      settle();
    };
  }
  function json(res, status, body) {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  }
  const rpcError = (id, message, code = -32000) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname !== mcpPath || closed) return json(res, 404, { error: "Not found" });
    // Legacy SSE completes POSTs before their tools have actually finished.
    // Only streamable HTTP can provide the result boundary this gate requires.
    if ((req.method === "GET" || req.method === "HEAD") && !req.headers["mcp-session-id"]) {
      return json(res, 405, { error: "This execution gate requires streamable HTTP MCP; legacy SSE is unsupported." });
    }
    if (!["POST", "GET", "DELETE"].includes(req.method)) return json(res, 405, { error: "Method not allowed" });
    let body = Buffer.alloc(0), messages = [], tools = [];
    try {
      if (req.method === "POST") {
        const chunks = []; let length = 0;
        for await (const chunk of req) {
          length += chunk.length;
          if (length > maxBody) return json(res, 413, { error: "Request body too large" });
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
        const parsed = JSON.parse(body.toString("utf8"));
        messages = Array.isArray(parsed) ? parsed : [parsed];
        tools = messages.filter(m => m?.method === "tools/call");
        if (tools.some(m => m.id == null)) return json(res, 400, rpcError(null, "Tool calls require a request id"));
        const requestIds = messages.filter(m => m?.id != null).map(m => JSON.stringify(m.id));
        if (new Set(requestIds).size !== requestIds.length) return json(res, 400, rpcError(null, "Request ids must be unique within a batch"));
      }
    } catch {
      return json(res, 400, rpcError(null, "Malformed MCP request"));
    }
    const finish = tools.length ? reserve(tools.length) : null;
    if (tools.length && !finish) return json(res, 200, messages.length === 1 ? rpcError(messages[0].id, SUPERSEDED) : messages.map(m => rpcError(m.id, SUPERSEDED)));
    const ids = new Set(tools.map(m => JSON.stringify(m.id)));
    let terminal = false;
    function complete(confirmed) { if (terminal) return; terminal = true; finish?.(confirmed); }
    const headers = { ...endToEndHeaders(req.headers), host: upstreamMcpUrl.host };
    const requestedSession = req.headers["mcp-session-id"];
    if (typeof requestedSession === "string" && mcpSessions.has(requestedSession)) mcpSessions.set(requestedSession, sessionHeaders(mcpSessions.get(requestedSession), headers));
    // The body has been buffered. Never forward the caller's chunked framing
    // alongside this new Content-Length, or Node rejects it before execution.
    delete headers["content-length"];
    if (req.method === "POST") headers["content-length"] = body.length;
    // The destination and its authentication query are owned by the host, not
    // by a model-supplied request path or URL.
    const transport = upstreamMcpUrl.protocol === "https:" ? https : http;
    let outgoing;
    try {
      outgoing = transport.request(upstreamMcpUrl, { method: req.method, headers }, incoming => {
        const initialized = messages.find(message => message?.method === "initialize");
        const sessionId = incoming.headers["mcp-session-id"];
        if (initialized && typeof sessionId === "string" && incoming.statusCode >= 200 && incoming.statusCode < 300) {
          mcpSessions.set(sessionId, sessionHeaders({}, headers, initialized.params?.protocolVersion));
        }
        if (!res.destroyed) res.writeHead(incoming.statusCode, endToEndHeaders(incoming.headers));
        const sse = String(incoming.headers["content-type"] || "").includes("text/event-stream");
        let text = "", tooLarge = false, responseUnknown = false;
        function observe(value) {
          for (const item of Array.isArray(value) ? value : [value]) {
            if (item && (Object.hasOwn(item, "result") || Object.hasOwn(item, "error"))) {
              const id = JSON.stringify(item.id);
              if (ids.has(id) && unknownOutcome(item)) { responseUnknown = true; markUnknown(); }
              ids.delete(id);
            }
            if (initialized && item?.id === initialized.id && typeof item.result?.protocolVersion === "string" && mcpSessions.has(sessionId)) {
              mcpSessions.set(sessionId, { ...mcpSessions.get(sessionId), "mcp-protocol-version": item.result.protocolVersion });
            }
          }
        }
        function releaseBackpressure() { incoming.resume(); }
        const cleanup = () => {
          res.removeListener("drain", releaseBackpressure);
          res.removeListener("close", releaseBackpressure);
        };
        // Bound downstream buffering while the caller reads slowly. If it
        // disconnects, resume immediately: the admitted operation's final
        // outcome still needs to be captured even with nobody left to read it.
        res.on("drain", releaseBackpressure);
        res.on("close", releaseBackpressure);
        incoming.setEncoding("utf8");
        incoming.on("data", chunk => {
          if (!res.destroyed && !res.write(chunk)) incoming.pause();
          if ((!finish && !initialized) || tooLarge) return;
          text += chunk;
          if (text.length > maxBody * 2) { tooLarge = true; text = ""; return; }
          if (sse) {
            let separator;
            while ((separator = /\r?\n\r?\n/.exec(text))) {
              const block = text.slice(0, separator.index); text = text.slice(separator.index + separator[0].length);
              const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
              if (data) { try { observe(JSON.parse(data)); } catch { /* progress can be non-JSON */ } }
            }
          }
        });
        incoming.on("end", () => {
          cleanup();
          requests.delete(outgoing);
          if (req.method === "DELETE" && typeof requestedSession === "string" && (incoming.statusCode >= 200 && incoming.statusCode < 300 || incoming.statusCode === 404)) mcpSessions.delete(requestedSession);
          if ((finish || initialized) && !sse && !tooLarge) { try { observe(JSON.parse(text)); } catch { /* unconfirmed response */ } }
          complete(!finish || !responseUnknown && !tooLarge && ids.size === 0);
          if (!res.destroyed) res.end();
        });
        incoming.on("aborted", () => { cleanup(); complete(false); res.destroy(); });
        incoming.on("error", () => { cleanup(); complete(false); res.destroy(); });
      });
      requests.add(outgoing);
      outgoing.on("error", () => {
        requests.delete(outgoing); complete(false);
        if (!res.headersSent) json(res, 502, rpcError(messages[0]?.id, "FigLink MCP connection failed")); else res.destroy();
      });
      outgoing.end(req.method === "POST" ? body : undefined);
      // A caller disappearing does not cancel an admitted external operation.
      // Keep reading the upstream result even after the downstream disconnects.
    } catch {
      complete(false); json(res, 502, rpcError(messages[0]?.id, "FigLink MCP connection failed"));
    }
  });
  server.on("connection", socket => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
  const wss = new WebSocket.WebSocketServer({ noServer: true, maxPayload: maxBody });
  server.on("upgrade", (req, socket, head) => {
    if (closed || new URL(req.url, "http://127.0.0.1").pathname !== wsPath) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, downstream => wss.emit("connection", downstream));
  });
  wss.on("connection", downstream => {
    const upstream = new WebSocket(upstreamWsUrl, { maxPayload: maxBody * 2 });
    const pending = new Map(), queued = [];
    const peer = { downstream, upstream, pending }; peers.add(peer);
    const send = value => { if (downstream.readyState === WebSocket.OPEN) downstream.send(JSON.stringify(value)); };
    function forward(message) {
      if (pending.has(JSON.stringify(message.id))) return send({ id: message.id, error: "Request id already in flight" });
      const finish = reserve();
      if (!finish) return send({ id: message.id, error: SUPERSEDED, code: "STEER_SUPERSEDED" });
      pending.set(JSON.stringify(message.id), finish);
      upstream.send(JSON.stringify(message), error => {
        if (!error) return;
        const completion = pending.get(JSON.stringify(message.id)); pending.delete(JSON.stringify(message.id)); completion?.(false);
        send({ id: message.id, error: "FigLink connection failed; operation outcome is unknown" });
      });
    }
    downstream.on("message", raw => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch { return send({ error: "Malformed command" }); }
      if (message?.id == null || typeof message.command !== "string" || !message.command) return send({ id: message?.id, error: "A command and request id are required" });
      if (paused || closed) return send({ id: message.id, error: SUPERSEDED, code: "STEER_SUPERSEDED" });
      if (upstream.readyState === WebSocket.OPEN) forward(message);
      else if (upstream.readyState === WebSocket.CONNECTING) queued.push(message);
      else send({ id: message.id, error: "FigLink connection is unavailable" });
    });
    upstream.on("open", () => { for (const message of queued.splice(0)) forward(message); });
    upstream.on("message", raw => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch { upstream.terminate(); return; }
      if (message?.id != null && (Object.hasOwn(message, "result") || Object.hasOwn(message, "error"))) {
        const finish = pending.get(JSON.stringify(message.id)); pending.delete(JSON.stringify(message.id)); finish?.(!unknownOutcome(message));
      }
      if (downstream.readyState === WebSocket.OPEN) downstream.send(raw.toString());
      if (downstream.readyState !== WebSocket.OPEN && !pending.size) upstream.close();
    });
    upstream.on("error", () => {});
    upstream.on("close", () => {
      peers.delete(peer);
      for (const finish of pending.values()) finish(false);
      pending.clear();
      for (const message of queued.splice(0)) send({ id: message.id, error: "FigLink connection is unavailable" });
      if (downstream.readyState === WebSocket.OPEN) downstream.close();
    });
    downstream.on("error", () => {});
    downstream.on("close", () => { queued.length = 0; if (!pending.size) upstream.close(); });
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = server.address().port;
  return {
    url: `ws://127.0.0.1:${port}${wsPath}`,
    mcpUrl: `http://127.0.0.1:${port}${mcpPath}`,
    get activeCount() { return active; },
    get uncertain() { return !!uncertainty; },
    pause() {
      paused = true;
      if (uncertainty) return Promise.reject(uncertainty);
      if (!active) return Promise.resolve();
      return new Promise((resolve, reject) => waiters.add({ resolve, reject }));
    },
    // Only the host may undo a deferred steer before retiring this turn. No
    // network endpoint can reopen the gate, and an uncertain/closed turn stays
    // revoked. Existing pause waiters still drain; the caller owns its epoch.
    resume() {
      if (closed) throw Object.assign(new Error("Execution gate is closed"), { code: "GATE_CLOSED" });
      if (uncertainty) throw uncertainty;
      paused = false;
    },
    close() {
      if (closePromise) return closePromise;
      closePromise = (async () => {
        closed = true; paused = true;
        if (active) uncertainty ||= unknown();
        settle();
        for (const request of requests) request.destroy();
        for (const peer of peers) { peer.downstream.terminate(); peer.upstream.terminate(); }
        for (const socket of sockets) socket.destroy();
        await new Promise(resolve => wss.close(() => server.close(resolve)));
        await cleanupMcpSessions();
      })();
      return closePromise;
    },
  };
}

module.exports = { createExecutionGate, SUPERSEDED };
