import type { AgentsInfo, ClientMessage, HostMessage } from "./protocol.ts";

export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "auth-failed";

export type WebSocketLike = {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
};
export type WebSocketCtor = new (url: string) => WebSocketLike;

export type HostClientOptions = {
  WebSocketCtor?: WebSocketCtor;
  requestTimeoutMs?: number;
  helloTimeoutMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  autoReconnect?: boolean;
  clientVersion?: string;
};

export type HelloInfo = { hostVersion: string; agents: AgentsInfo; folders: string[] };

type Pending = {
  reqId: string;
  match: ((msg: HostMessage) => boolean) | null;
  resolve: (msg: HostMessage) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

let reqCounter = 0;
const OPEN = 1;

export class HostClient {
  status: ConnectionStatus = "disconnected";
  hello: HelloInfo | null = null;
  lastError: string | null = null;

  private opts: HostClientOptions;
  private ws: WebSocketLike | null = null;
  private url = "";
  private token = "";
  private wantOpen = false;
  private everConnected = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pending = new Map<string, Pending>();
  private messageHandlers = new Set<(msg: HostMessage) => void>();
  private statusHandlers = new Set<(status: ConnectionStatus, info?: { reconnected?: boolean; reason?: string }) => void>();
  private helloWaiter: { resolve: (h: HelloInfo) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(opts?: HostClientOptions) {
    this.opts = opts || {};
  }

  onMessage(handler: (msg: HostMessage) => void): () => void {
    this.messageHandlers.add(handler);
    return () => {
      this.messageHandlers.delete(handler);
    };
  }

  onStatus(handler: (status: ConnectionStatus, info?: { reconnected?: boolean; reason?: string }) => void): () => void {
    this.statusHandlers.add(handler);
    return () => {
      this.statusHandlers.delete(handler);
    };
  }

  /** Opens the socket and performs the hello handshake. Rejects on hello.error (no retry) or first-connect failure. */
  connect(url: string, token: string): Promise<HelloInfo> {
    this.closeInternal(false);
    this.url = url;
    this.token = token;
    this.wantOpen = true;
    this.everConnected = false;
    this.attempt = 0;
    return new Promise<HelloInfo>((resolve, reject) => {
      this.helloWaiter = {
        resolve,
        reject,
        timer: setTimeout(() => this.failHello(new Error("Host did not answer hello")), this.opts.helloTimeoutMs ?? 5000),
      };
      this.open();
    });
  }

  /** Clean close: no reconnect, pending requests rejected. */
  close(): void {
    this.closeInternal(true);
  }

  send(msg: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== OPEN) throw new Error("Not connected to the agent host");
    this.ws.send(JSON.stringify(msg));
  }

  /** Sends with a reqId and resolves with the reply carrying the same reqId (or one accepted by `match`). */
  request<T extends HostMessage = HostMessage>(
    msg: ClientMessage,
    options?: { timeoutMs?: number; match?: (msg: HostMessage) => boolean },
  ): Promise<T> {
    const reqId = "r" + ++reqCounter;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error("Request timed out: " + msg.type));
      }, options?.timeoutMs ?? this.opts.requestTimeoutMs ?? 10000);
      this.pending.set(reqId, {
        reqId,
        match: options?.match ?? null,
        resolve: resolve as (m: HostMessage) => void,
        reject,
        timer,
      });
      try {
        this.send({ ...msg, reqId } as ClientMessage);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(reqId);
        reject(err as Error);
      }
    });
  }

  private setStatus(status: ConnectionStatus, info?: { reconnected?: boolean; reason?: string }) {
    this.status = status;
    for (const h of [...this.statusHandlers]) h(status, info);
  }

  private open() {
    const Ctor = this.opts.WebSocketCtor ?? (globalThis as unknown as { WebSocket: WebSocketCtor }).WebSocket;
    this.setStatus("connecting");
    let ws: WebSocketLike;
    try {
      ws = new Ctor(this.url);
    } catch (err) {
      this.handleDrop(String((err as Error).message || err));
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      ws.send(JSON.stringify({ type: "hello", token: this.token, client: "plugin", version: this.opts.clientVersion ?? "1" }));
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      let msg: HostMessage;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== "string") return;
      this.dispatch(msg);
    };
    ws.onerror = () => {};
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.handleDrop("Connection closed");
    };
  }

  private dispatch(msg: HostMessage) {
    if (msg.type === "hello.ok") {
      const reconnected = this.everConnected;
      this.everConnected = true;
      this.attempt = 0;
      this.lastError = null;
      this.hello = { hostVersion: msg.hostVersion, agents: msg.agents, folders: msg.folders };
      this.setStatus("connected", { reconnected });
      if (this.helloWaiter) {
        clearTimeout(this.helloWaiter.timer);
        const w = this.helloWaiter;
        this.helloWaiter = null;
        w.resolve(this.hello);
      }
    } else if (msg.type === "hello.error") {
      this.lastError = msg.reason;
      this.wantOpen = false;
      this.cancelReconnect();
      const ws = this.ws;
      this.ws = null;
      if (ws) ws.close();
      this.rejectAll(new Error(msg.reason));
      this.setStatus("auth-failed", { reason: msg.reason });
      this.failHello(new Error(msg.reason));
      return;
    }
    // Replies
    for (const p of [...this.pending.values()]) {
      const byId = msg.reqId !== undefined && msg.reqId === p.reqId;
      const byMatch = p.match ? p.match(msg) : false;
      if (!byId && !byMatch) continue;
      clearTimeout(p.timer);
      this.pending.delete(p.reqId);
      if (msg.type === "error" || msg.type === "chat.error") p.reject(Object.assign(new Error(msg.message), { code: (msg as { code?: string }).code }));
      else p.resolve(msg);
      break;
    }
    for (const h of [...this.messageHandlers]) h(msg);
  }

  private handleDrop(reason: string) {
    this.rejectAll(new Error(reason));
    // First connect attempt failed: report it, but keep retrying in the background.
    if (!this.everConnected) this.failHello(new Error(reason));
    if (!this.wantOpen) {
      this.setStatus("disconnected", { reason });
      return;
    }
    this.setStatus("disconnected", { reason });
    if (this.opts.autoReconnect === false) return;
    const base = this.opts.reconnectBaseMs ?? 500;
    const max = this.opts.reconnectMaxMs ?? 10000;
    const delay = Math.min(max, base * 2 ** this.attempt);
    this.attempt++;
    this.cancelReconnect();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.wantOpen) this.open();
    }, delay);
  }

  private failHello(err: Error) {
    if (!this.helloWaiter) return;
    clearTimeout(this.helloWaiter.timer);
    const w = this.helloWaiter;
    this.helloWaiter = null;
    w.reject(err);
  }

  private rejectAll(err: Error) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  private cancelReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private closeInternal(report: boolean) {
    this.wantOpen = false;
    this.cancelReconnect();
    const ws = this.ws;
    this.ws = null;
    this.failHello(new Error("Connection closed"));
    this.rejectAll(new Error("Connection closed"));
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    if (report && this.status !== "disconnected") this.setStatus("disconnected", { reason: "closed" });
  }
}
