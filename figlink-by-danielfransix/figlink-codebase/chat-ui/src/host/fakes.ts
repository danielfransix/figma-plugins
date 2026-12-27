import type { WebSocketLike } from "./client.ts";
import type { PluginBridge } from "./store.ts";
import type { PluginToUi, UiToPlugin } from "./protocol.ts";

export class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];
  static reset() {
    FakeWebSocket.instances = [];
  }
  static last(): FakeWebSocket {
    return FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  }
  readyState = 0;
  url: string;
  sent: any[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  /** optional auto-reply hook: called for every client message */
  autoReply: ((msg: any, ws: FakeWebSocket) => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => this.open());
  }
  open() {
    this.readyState = 1;
    if (this.onopen) this.onopen({});
  }
  send(data: string) {
    const msg = JSON.parse(data);
    this.sent.push(msg);
    if (this.autoReply) queueMicrotask(() => this.autoReply && this.autoReply(msg, this));
  }
  receive(msg: unknown) {
    if (this.onmessage) this.onmessage({ data: JSON.stringify(msg) });
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (this.onclose) this.onclose({});
  }
  /** simulate the server dropping the connection */
  drop() {
    this.close();
  }
  sentOfType(type: string) {
    return this.sent.filter((m) => m.type === type);
  }
}

export const HELLO_OK = {
  type: "hello.ok",
  hostVersion: "1.0.0",
  agents: { claude: { installed: true, version: "2" }, codex: { installed: false }, antigravity: { installed: true, version: "1.6.4" } },
  folders: ["C:/a"],
};

/** Default host behaviour: accepts hello, answers requests. */
export function standardHost(token = "good", opts?: { queue?: boolean }) {
  // Optional run/queue emulation: the first send makes the chat busy, later sends queue
  // until `finishTurn(ws, chatId)` (exposed on the returned function) runs, steer interrupts.
  const runs = new Map<string, { busy: boolean; queue: { messageId: string; text: string; attachments: number }[] }>();
  const run = (chatId: string) => {
    let r = runs.get(chatId);
    if (!r) runs.set(chatId, (r = { busy: false, queue: [] }));
    return r;
  };
  const emitState = (ws: FakeWebSocket, chatId: string) =>
    ws.receive({ type: "chat.state", chatId, state: run(chatId).busy ? "busy" : "idle", queued: run(chatId).queue.length });
  const emitQueue = (ws: FakeWebSocket, chatId: string, reqId?: string) =>
    ws.receive({ type: "chat.queue", chatId, items: run(chatId).queue.map((i) => ({ ...i })), reqId });
  /** host starts sending the next queued message (or goes idle) */
  const advance = (ws: FakeWebSocket, chatId: string) => {
    const r = run(chatId);
    const next = r.queue.shift();
    if (next) ws.receive({ type: "chat.user_message", chatId, messageId: next.messageId });
    else r.busy = false;
    emitQueue(ws, chatId);
    emitState(ws, chatId);
  };
  const handler = (msg: any, ws: FakeWebSocket) => {
    const echo = (r: any) => ws.receive({ ...r, reqId: msg.reqId });
    if (opts?.queue) {
      switch (msg.type) {
        case "chat.send": {
          const r = run(msg.chatId);
          echo({ type: "chat.accepted", chatId: msg.chatId, messageId: msg.messageId });
          if (!r.busy) {
            r.busy = true;
            ws.receive({ type: "chat.user_message", chatId: msg.chatId, messageId: msg.messageId, text: msg.text, ...(msg.displayText !== undefined ? { displayText: msg.displayText } : {}), attachments: msg.attachments });
            emitState(ws, msg.chatId);
            return;
          }
          r.queue.push({ messageId: msg.messageId, text: msg.text, ...(msg.displayText !== undefined ? { displayText: msg.displayText } : {}), attachments: (msg.attachments || []).length });
          emitQueue(ws, msg.chatId);
          emitState(ws, msg.chatId);
          if (msg.steer) steer(ws, msg.chatId, msg.messageId);
          return;
        }
        case "chat.steer":
          steer(ws, msg.chatId, msg.messageId, msg.reqId);
          return;
        case "chat.cancel_queued": {
          const r = run(msg.chatId);
          const i = r.queue.findIndex((q) => q.messageId === msg.messageId);
          if (i < 0) {
            ws.receive({ type: "error", reqId: msg.reqId, message: "That message is no longer queued" });
            return;
          }
          r.queue.splice(i, 1);
          emitQueue(ws, msg.chatId, msg.reqId);
          emitState(ws, msg.chatId);
          return;
        }
        default:
          break;
      }
    }
    switch (msg.type) {
      case "hello":
        if (msg.token === token) ws.receive(HELLO_OK);
        else ws.receive({ type: "hello.error", reason: "bad token" });
        break;
      case "folder.check":
        echo({
          type: "folder.result",
          path: msg.path,
          ok: msg.path !== "bad",
          error: msg.path === "bad" ? "not a folder" : undefined,
          sessions: { claude: [{ id: "s1", title: "Old", updatedAt: 1 }], codex: [], antigravity: [] },
        });
        break;
      case "models.list":
        echo({ type: "models", agent: msg.agent, models: [{ id: "m", label: "M", efforts: ["low"] }] });
        break;
      case "conversation.list":
        echo({ type: "conversation.list", conversations: [] });
        break;
      case "chat.configure":
        echo({ ...msg, type: "chat.configured" });
        break;
      case "chat.send":
        echo({ type: "chat.accepted", chatId: msg.chatId, messageId: msg.messageId });
        ws.receive({ type: "chat.user_message", chatId: msg.chatId, messageId: msg.messageId, text: msg.text, ...(msg.displayText !== undefined ? { displayText: msg.displayText } : {}), attachments: msg.attachments });
        break;
      case "chat.start":
        echo({ type: "chat.started", chatId: msg.chatId, sessionId: msg.sessionId || "sess-1", title: "Hello" });
        break;
      case "chat.history":
        echo({
          type: "chat.history",
          items: [
            { kind: "user", text: "Hi" },
            { kind: "assistant", text: "Hello there" },
            { kind: "tool", name: "Read", input: { path: "a" }, result: "ok" },
          ],
        });
        break;
      case "figma.token.status":
        echo({ type: "figma.token", present: true });
        break;
      case "file.pick":
        echo({ type: "file.picked", paths: ["C:/proj/design.png", "D:/docs/brief.pdf"] });
        break;
      case "file.upload":
        if (msg.name === "boom.bin") echo({ type: "error", message: "disk full" });
        else echo({ type: "file.uploaded", path: "C:/state/uploads/x1/" + msg.name, name: msg.name, size: msg.data.length });
        break;
      default:
        break;
    }
  };
  /** interrupt: end the current turn, then send the steered message next */
  function steer(ws: FakeWebSocket, chatId: string, messageId: string, reqId?: string) {
    const r = run(chatId);
    const i = r.queue.findIndex((q) => q.messageId === messageId);
    if (i < 0) {
      ws.receive({ type: "error", reqId, message: "That message is no longer queued" });
      return;
    }
    const [item] = r.queue.splice(i, 1);
    r.queue.unshift(item);
    emitQueue(ws, chatId, reqId);
    ws.receive({ type: "chat.event", chatId, event: { type: "done", sessionId: "sess-1", isError: false } });
    advance(ws, chatId);
  }
  const host = Object.assign(handler, {
    /** the current turn ends normally; the next queued message starts */
    finishTurn: (ws: FakeWebSocket, chatId: string) => {
      ws.receive({ type: "chat.event", chatId, event: { type: "done", sessionId: "sess-1", isError: false } });
      advance(ws, chatId);
    },
  });
  return host;
}

export function fakeBridge(initialStorage?: Record<string, unknown>) {
  const handlers = new Set<(m: PluginToUi) => void>();
  const posted: UiToPlugin[] = [];
  const storage: Record<string, unknown> = { ...(initialStorage || {}) };
  const bridge: PluginBridge & {
    posted: UiToPlugin[];
    storage: Record<string, unknown>;
    emit(m: PluginToUi): void;
    onPost: ((m: UiToPlugin) => void) | null;
  } = {
    posted,
    storage,
    onPost: null,
    post(m) {
      posted.push(m);
      if (m.type === "chat/storage-set") storage[m.key] = m.value;
      if (m.type === "chat/storage-get") {
        queueMicrotask(() => bridge.emit({ type: "chat/storage-value", key: m.key, value: storage[m.key] }));
      }
      if (bridge.onPost) bridge.onPost(m);
    },
    listen(h) {
      handlers.add(h);
      return () => {
        handlers.delete(h);
      };
    },
    emit(m) {
      for (const h of [...handlers]) h(m);
    },
  };
  return bridge;
}

export const tick = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));
