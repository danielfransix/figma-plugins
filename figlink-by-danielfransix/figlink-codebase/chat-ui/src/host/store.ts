import { HostClient } from "./client.ts";
import type { ConnectionStatus, HelloInfo, WebSocketCtor } from "./client.ts";
import { parseFileKey, threadToAttachment } from "./comments.ts";
import { normalizeQuote, quoteLabel } from "./quote.ts";
import { resolveNodeNavigation } from "./node-navigation.ts";
import type { NodeTarget } from "./node-navigation.ts";
import type {
  AgentId,
  AgentsInfo,
  Attachment,
  CommentAttachment,
  ChatEvent,
  ChatMode,
  ConversationSummary,
  ConversationSnapshot,
  PendingSwitch,
  ChatRunState,
  ClientMessage,
  CommentThread,
  FileContext,
  HostMessage,
  Model,
  PermissionMode,
  PluginToUi,
  QueueItem,
  RestoredAttachment,
  Question,
  SelectionNode,
  Session,
  Transport,
  UiToPlugin,
} from "./protocol.ts";

// ---------- plugin bridge ----------

export type PluginBridge = {
  post(msg: UiToPlugin): void;
  listen(handler: (msg: PluginToUi) => void): () => void;
};

export function createWindowBridge(): PluginBridge {
  return {
    post(msg) {
      parent.postMessage({ pluginMessage: msg }, "*");
    },
    listen(handler) {
      const fn = (e: MessageEvent) => {
        const m = e && e.data && e.data.pluginMessage;
        if (m && typeof m.type === "string" && m.type.startsWith("chat/")) handler(m as PluginToUi);
      };
      window.addEventListener("message", fn);
      return () => window.removeEventListener("message", fn);
    },
  };
}

// ---------- state types ----------

export type Settings = {
  mode: ChatMode;
  placement: "external" | "builtin";
  transport: Transport;
  agent: AgentId;
  model: Record<AgentId, string>;
  effort: Record<AgentId, string>;
  permissionMode: PermissionMode;
  folder: string;
  token: string;
  /** Legacy single global key; only read as a one-time fallback, see effectiveFileKey. */
  fileKey: string;
  /** Pasted Figma file keys per Figlink file id, for when the plugin cannot report the real key */
  fileKeys: Record<string, string>;
};

export type FileInfo = Extract<PluginToUi, { type: "chat/file-info" }>;

/**
 * The Figma file key to use for comments and agent context. Order: key reported by the plugin, key saved for
 * this Figlink file id, then the legacy global key if no per-file key exists at all (single unknown file).
 */
export function effectiveFileKey(s: Pick<ChatState, "pluginFileKey" | "fileInfo" | "settings">): string {
  if (s.pluginFileKey) return s.pluginFileKey;
  if (s.fileInfo?.fileKey) return s.fileInfo.fileKey;
  const id = s.fileInfo?.figlinkFileId;
  const map = s.settings.fileKeys || {};
  if (id && map[id]) return map[id];
  if (Object.keys(map).length === 0) return s.settings.fileKey || "";
  return "";
}

export const MIN_WINDOW = { width: 320, height: 400 };
export const MAX_WINDOW = { width: 1200, height: 1400 };
export const MAX_SELECTION_CHIPS = 20;
export const MAX_MESSAGE_ATTACHMENTS = 30;

export function clampWindowSize(width: number, height: number): { width: number; height: number } {
  const c = (v: number, min: number, max: number) => Math.round(Math.min(max, Math.max(min, Number.isFinite(v) ? v : min)));
  return { width: c(width, MIN_WINDOW.width, MAX_WINDOW.width), height: c(height, MIN_WINDOW.height, MAX_WINDOW.height) };
}

export type FolderCheck = {
  path: string;
  ok: boolean;
  error?: string;
  sessions: { claude: Session[]; codex: Session[]; antigravity?: Session[] };
};

export type AttachmentSummary = { nodes: number; names: string[]; image: boolean };

/** An attachment the user is composing (before send). Images carry base64 data, files carry a local path. */
export type DraftAttachment =
  | {
      id: string;
      kind: "image";
      name: string;
      mime: string;
      data: string;
      size: number;
      status: "ready";
      width?: number;
      height?: number;
      nodeIds?: string[];
      /** true for the screenshot added by attachSelection */
      fromSelection?: boolean;
      sourceNodeAttachmentId?: string;
    }
  | { id: string; kind: "file"; name: string; path?: string; size?: number; status: "uploading" | "ready" }
  /** one selected layer added by attachSelection */
  | {
      id: string;
      kind: "node";
      name: string;
      nodeId: string;
      nodeType: string;
      capturing?: boolean;
      captureError?: string;
      fileKey?: string;
      figlinkFileId?: string;
      pageId?: string;
      editorType?: "figma" | "figjam";
      width?: number;
      height?: number;
      parent?: string;
      status: "ready";
    }
  /** text selected from a chat bubble (see quote.ts) */
  | { id: string; kind: "quote"; speaker: "user" | "agent"; text: string; messageId?: string; turn?: number; status: "ready" }
  /** "+N more" chip for layers beyond MAX_SELECTION_CHIPS; display only, never sent */
  | { id: string; kind: "more"; name: string; count: number; status: "ready" }
  /** a Figma comment thread; `replies` are shown on hover and sent to the agent */
  | { id: string; kind: "comment"; name: string; thread: CommentAttachment; status: "ready" };

export type CommentsState = { status: "idle" | "loading" | "ready" | "error"; threads: CommentThread[]; error: string | null; needsToken: boolean };

/** What the sent user message shows for pasted or picked attachments. */
export type SentAttachment = (
  | { kind: "image"; name: string; mime: string; data?: string; artifactId?: string }
  | { kind: "node"; name: string; nodeId: string; nodeType: string; fileKey?: string; figlinkFileId?: string; pageId?: string; editorType?: "figma" | "figjam" }
  | { kind: "file"; name: string; path: string }
  | { kind: "quote"; name: string; text: string }
  | { kind: "comment"; name: string; text: string }
) & { inlineOffset?: number };

export const MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export type ChatMessage = (
  | { id: string; kind: "user"; text: string; attachments: AttachmentSummary; extras?: SentAttachment[] }
  | ({ id: string; kind: "assistant"; text: string } & import("./protocol.ts").AssistantMessageMetadata)
  | { id: string; kind: "thinking"; text: string }
  | {
      id: string;
      kind: "tool";
      toolUseId: string;
      name: string;
      input: unknown;
      status: "running" | "ok" | "error";
      result?: string;
    }
  | { id: string; kind: "notice"; text: string; action?: "resume" }
  | { id: string; kind: "error"; text: string }
  | ({ id: string; kind: "subagent" } & import("./protocol.ts").SubagentInfo)
) & import("./protocol.ts").AgentScope;

export const RESUME_TASKS_PROMPT = "Check for unfinished or interrupted tasks and finish them up.";

export type ActiveChat = {
  forkingMessageId?: string;
  forkError?: string;
  draftScope?: string;
  carryDraftFrom?: string;
  recovering?: boolean;
  cancellingSwitch?: boolean;
  mode?: ChatMode;
  conversationId?: string;
  agent?: AgentId;
  model?: string;
  effort?: string;
  permissionMode?: PermissionMode;
  transport?: Transport;
  folder?: string;
  revision?: number;
  pendingSwitch?: PendingSwitch | null;
  recoveryRequired?: boolean;
  nativeHistoryUnavailable?: boolean;
  chatId: string;
  sessionId: string | null;
  title: string;
  /** true until chat.started arrives */
  starting: boolean;
  /** Host is reachable but restoring this conversation needs another attempt. */
  resumeError?: string;
  /** true while send() collects the selection screenshot */
  preparing: boolean;
  state: ChatRunState;
  queued: number;
  /** Messages waiting behind the current turn, in send order (host `chat.queue` is authoritative). */
  queue: QueueItem[];
  /** Brief inline problem with a steer or cancel (for example "That message is no longer queued"). */
  queueNotice?: string;
  messages: ChatMessage[];
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
};

export type SelectionState = { editorType?: string; nodes: SelectionNode[] };
export type SelectionImage = { mime: "image/png"; data: string; width?: number; height?: number; nodeIds?: string[] };
export type PermissionRequest = { requestId: string; chatId: string; tool: string; input: unknown; description?: string };
export type QuestionRequest = { requestId: string; chatId: string; questions: Question[] };

export type ChatState = {
  connection: ConnectionStatus;
  connectionError: string | null;
  hostVersion: string | null;
  /** Whether the host has a Figma REST token (needed for comments). */
  figmaToken: "unknown" | "present" | "missing";
  agents: AgentsInfo | null;
  settings: Settings;
  settingsLoaded: boolean;
  folders: string[];
  folderChecking: boolean;
  folderCheck: FolderCheck | null;
  models: Record<AgentId, Model[]>;
  conversations: ConversationSummary[];
  /** Per conversation: a turn is running, or the chat is waiting for a permission or answer. Kept for chats in the background too. */
  chatActivity: Record<string, { running: boolean; waiting: boolean }>;
  activeChat: ActiveChat | null;
  selection: SelectionState;
  selectionImage: SelectionImage | null;
  permissionRequests: PermissionRequest[];
  questionRequests: QuestionRequest[];
  lastError: string | null;
  draftAttachments: DraftAttachment[];
  /** last problem attaching a file (too big, upload failed); cleared on the next attach or send */
  attachError: string | null;
  comments: CommentsState;
  /** real file key reported by the plugin (chat/file-key), if available */
  pluginFileKey: string | null;
  /** file the plugin is open in (chat/file-info) */
  fileInfo: FileInfo | null;
};

export function defaultSettings(): Settings {
  return {
    mode: "native",
    placement: "external",
    transport: "cli",
    agent: "claude",
    model: { claude: "sonnet", codex: "", antigravity: "" },
    effort: { claude: "", codex: "", antigravity: "" },
    permissionMode: "manual",
    folder: "",
    token: "",
    fileKey: "",
    fileKeys: {},
  };
}

function initialState(): ChatState {
  return {
    connection: "disconnected",
    connectionError: null,
    hostVersion: null,
    figmaToken: "unknown",
    agents: null,
    settings: defaultSettings(),
    settingsLoaded: false,
    folders: [],
    folderChecking: false,
    folderCheck: null,
    models: { claude: [], codex: [], antigravity: [] },
    conversations: [],
    chatActivity: {},
    activeChat: null,
    selection: { nodes: [] },
    selectionImage: null,
    permissionRequests: [],
    questionRequests: [],
    lastError: null,
    draftAttachments: [],
    attachError: null,
    comments: { status: "idle", threads: [], error: null, needsToken: false },
    pluginFileKey: null,
    fileInfo: null,
  };
}

// ---------- store ----------

export type StoreOptions = {
  bridge?: PluginBridge;
  createClient?: () => HostClient;
  WebSocketCtor?: WebSocketCtor;
  url?: string;
  selectionTimeoutMs?: number;
  storageTimeoutMs?: number;
  settingsKey?: string;
};

// "localhost" matches how the plugin already reaches the link server (ws://localhost:9001).
export const DEFAULT_HOST_URL = "ws://localhost:9002";

export function createChatStore(options?: StoreOptions) {
  const o = options || {};
  const selectionTimeoutMs = o.selectionTimeoutMs ?? 3000;
  const storageTimeoutMs = o.storageTimeoutMs ?? 1500;
  const settingsKey = o.settingsKey ?? "settings";
  const hostUrl = o.url ?? DEFAULT_HOST_URL;

  let state = initialState();
  const listeners = new Set<() => void>();
  let bridge: PluginBridge | null = o.bridge ?? null;
  let unlistenBridge: (() => void) | null = null;
  let client: HostClient | null = null;
  let seq = 0;
  /** Outgoing messages waiting in the host queue, kept so `chat.user_message` can render them like an immediate send. */
  const draftsByScope = new Map<string, DraftAttachment[]>();
  const pendingSends = new Map<string, { chatId: string; row: Extract<ChatMessage, { kind: "user" }> }>();
  const uncertainSends = new Map<string, Map<string, Extract<ClientMessage, { type: "chat.send" }>>>();
  const attachmentPreviews = new Map<string, { mime: string; data: string }>();
  const pendingAttachmentPreviews = new Map<string, Promise<{ mime: string; data: string }>>();
  /** At most one queue mutation per message until its host acknowledgment. */
  const queueControls = new Map<string, object>();
  function dropPending(keep?: (chatId: string) => boolean) {
    for (const [id, p] of [...pendingSends]) {
      if (!keep || !keep(p.chatId)) {
        pendingSends.delete(id);
      }
    }
    if (!keep) queueControls.clear();
  }
  function setQueueNotice(chatId: string, text: string | undefined) {
    updateChat(chatId, (c) => (c.queueNotice === text ? c : { ...c, queueNotice: text }));
    if (text) {
      const t = setTimeout(() => updateChat(chatId, (c) => (c.queueNotice === text ? { ...c, queueNotice: undefined } : c)), 5000);
      (t as unknown as { unref?: () => void }).unref?.();
    }
  }
  function newMessageId(): string {
    const id = globalThis.crypto?.randomUUID?.();
    return id ?? nextId("m-");
  }
  let startPromise: Promise<void> | null = null;
  const pluginWaiters = new Set<(m: PluginToUi) => void>();

  function getState(): ChatState {
    return state;
  }
  function subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }
  function setState(patch: Partial<ChatState> | ((s: ChatState) => Partial<ChatState>)) {
    const p = typeof patch === "function" ? patch(state) : patch;
    state = { ...state, ...p };
    for (const l of [...listeners]) l();
  }
  function nextId(prefix: string): string {
    seq++;
    return prefix + Date.now().toString(36) + "-" + seq;
  }
  function getBridge(): PluginBridge {
    if (!bridge) bridge = createWindowBridge();
    return bridge;
  }
  function post(msg: UiToPlugin) {
    try {
      getBridge().post(msg);
    } catch {
      // not inside Figma (dev server): ignore
    }
  }
  function waitPlugin<T extends PluginToUi>(pred: (m: PluginToUi) => m is T, timeoutMs: number): Promise<T | null> {
    return new Promise((resolve) => {
      const waiter = (m: PluginToUi) => {
        if (!pred(m)) return;
        clearTimeout(timer);
        pluginWaiters.delete(waiter);
        resolve(m);
      };
      const timer = setTimeout(() => {
        pluginWaiters.delete(waiter);
        resolve(null);
      }, timeoutMs);
      pluginWaiters.add(waiter);
    });
  }

  // ----- chat helpers -----

  function updateChat(chatId: string, fn: (c: ActiveChat) => ActiveChat) {
    setState((s) => (s.activeChat && s.activeChat.chatId === chatId ? { activeChat: fn(s.activeChat) } : {}));
  }
  function addMessage(chatId: string, msg: ChatMessage) {
    updateChat(chatId, (c) => ({ ...c, messages: [...c.messages, msg] }));
  }

  function applyEvent(chatId: string, ev: ChatEvent) {
    updateChat(chatId, (c) => {
      const msgs = c.messages;
      const scope = ev.agentId ? { agentId: ev.agentId, ...(ev.parentAgentId ? { parentAgentId: ev.parentAgentId } : {}) } : {};
      if (ev.agentId && ["init", "done", "usage"].includes(ev.type)) return c;
      const apply = (): ActiveChat => {
      switch (ev.type) {
        case "subagent": {
          const id = "agent:" + ev.agentId;
          const previous = msgs.find(message => message.id === id);
          const row: ChatMessage = { ...previous, ...ev, id, kind: "subagent",
            name: ev.name ?? (previous?.kind === "subagent" ? previous.name : undefined),
            task: ev.task ?? (previous?.kind === "subagent" ? previous.task : undefined),
            report: ev.report ?? (previous?.kind === "subagent" ? previous.report : undefined),
            parentAgentId: ev.parentAgentId ?? previous?.parentAgentId,
          };
          return { ...c, messages: previous ? msgs.map(message => message.id === id ? row : message) : [...msgs, row] };
        }
        case "init":
          return { ...c, sessionId: c.sessionId ?? ev.sessionId };
        case "text": {
          const id = "a:" + ev.id;
          const i = msgs.findIndex((m) => m.id === id);
          const previous = i >= 0 && msgs[i].kind === "assistant" ? msgs[i] as Extract<ChatMessage, { kind: "assistant" }> : undefined;
          const row: ChatMessage = { ...previous, id, kind: "assistant", text: ev.text, ...scope,
            timestamp: previous?.timestamp ?? ev.timestamp, anchorId: ev.anchorId ?? previous?.anchorId,
            completed: ev.completed ?? previous?.completed,
          };
          return { ...c, messages: i >= 0 ? msgs.map((m, k) => (k === i ? row : m)) : [...msgs, row] };
        }
        case "thinking": {
          const last = msgs[msgs.length - 1];
          if (last && last.kind === "thinking" && last.agentId === ev.agentId) {
            return { ...c, messages: [...msgs.slice(0, -1), { ...last, text: last.text + ev.text }] };
          }
          return { ...c, messages: [...msgs, { id: nextId("th"), kind: "thinking", text: ev.text, ...scope }] };
        }
        case "tool_use": {
          const id = "t:" + ev.toolUseId;
          const row: ChatMessage = {
            id,
            kind: "tool",
            toolUseId: ev.toolUseId,
            name: ev.name,
            input: ev.input,
            status: "running",
            ...scope,
          };
          const i = msgs.findIndex((m) => m.id === id);
          return { ...c, messages: i >= 0 ? msgs.map((m, k) => (k === i ? row : m)) : [...msgs, row] };
        }
        case "tool_result": {
          const id = "t:" + ev.toolUseId;
          const status = ev.isError ? "error" : "ok";
          const i = msgs.findIndex((m) => m.id === id);
          if (i < 0) {
            const row: ChatMessage = {
              id,
              kind: "tool",
              toolUseId: ev.toolUseId,
              name: "tool",
              input: undefined,
              status,
              result: ev.content,
              ...scope,
            };
            return { ...c, messages: [...msgs, row] };
          }
          return {
            ...c,
            messages: msgs.map((m, k) => (k === i && m.kind === "tool" ? { ...m, status, result: ev.content } : m)),
          };
        }
        case "usage":
          return {
            ...c,
            usage: {
              inputTokens: c.usage.inputTokens + ev.inputTokens,
              outputTokens: c.usage.outputTokens + ev.outputTokens,
              costUsd: c.usage.costUsd + (ev.costUsd || 0),
            },
          };
        case "done": {
          const next = { ...c, sessionId: ev.sessionId || c.sessionId };
          if (ev.isError) {
            return {
              ...next,
              messages: [...msgs, { id: nextId("er"), kind: "error", text: ev.result || "The agent stopped with an error." }],
            };
          }
          return next;
        }
        case "error":
          return { ...c, messages: [...msgs, { id: nextId("er"), kind: "error", text: ev.message, ...scope }] };
        default:
          return c;
      }
      };
      return apply();
    });
  }

  function durableUserRow(id: string, text: string, attachments: RestoredAttachment[] = [], displayText?: string, context?: FileContext): Extract<ChatMessage, { kind: "user" }> {
    text = displayText ?? text;
    const extras: SentAttachment[] = [];
    for (const attachment of attachments) {
      const placement = typeof attachment.inlineOffset === "number" && Number.isFinite(attachment.inlineOffset)
        ? { inlineOffset: Math.min(text.length, Math.max(0, Math.floor(attachment.inlineOffset))) }
        : {};
      if (attachment.kind === "image") {
        const reference = attachment as { path?: string; artifactId?: string };
        if (attachment.data || reference.artifactId) extras.push({ kind: "image", name: attachment.name || "Image", mime: attachment.mime, data: attachment.data, artifactId: reference.artifactId, ...placement });
        else {
          extras.push({ kind: "file", name: attachment.name || "Saved image", path: reference.path || reference.artifactId || "Image stored with this conversation", ...placement });
        }
      }
      else if (attachment.kind === "node") {
        // Older records inherit only their own saved turn context. Never infer
        // a historical attachment's file from the currently open Figma file.
        const source = attachment.fileKey || attachment.figlinkFileId ? attachment : context;
        extras.push({ kind: "node", name: attachment.name, nodeId: attachment.id, nodeType: attachment.type,
          ...(source?.fileKey ? { fileKey: source.fileKey } : {}), ...(source?.figlinkFileId ? { figlinkFileId: source.figlinkFileId } : {}),
          ...(attachment.pageId || source?.pageId ? { pageId: attachment.pageId || source?.pageId } : {}),
          ...(source?.editorType ? { editorType: source.editorType } : {}), ...placement });
      }
      else if (attachment.kind === "file") extras.push({ kind: "file", name: attachment.name, path: attachment.path, ...placement });
      else if (attachment.kind === "quote") extras.push({ kind: "quote", name: quoteLabel(attachment.speaker, attachment.text), text: attachment.text, ...placement });
      else if (attachment.kind === "comment") extras.push({ kind: "comment", name: "Comment by " + attachment.author, text: [attachment.message, ...attachment.replies.map(reply => reply.author + ": " + reply.message)].join("\n"), ...placement });
    }
    return { id: id.startsWith("u:") ? id : "u:" + id, kind: "user", text, attachments: summarize(attachments), ...(extras.length ? { extras } : {}) };
  }

  function cacheAttachmentPreview(key: string, preview: { mime: string; data: string }) {
    attachmentPreviews.delete(key);
    attachmentPreviews.set(key, preview);
    let size = [...attachmentPreviews.values()].reduce((total, entry) => total + entry.data.length, 0);
    while (attachmentPreviews.size > 12 || size > 32 * 1024 * 1024) {
      const oldest = attachmentPreviews.entries().next().value;
      if (!oldest) break;
      size -= oldest[1].data.length;
      attachmentPreviews.delete(oldest[0]);
    }
  }

  /** Canonical queue/dispatch records replace inline bytes with saved references.
   * Keep bytes we already have so a just-sent image needs no second host request. */
  function retainSentImagePreviews(scope: string, previous: Extract<ChatMessage, { kind: "user" }> | undefined, attachments: RestoredAttachment[]) {
    const originals = previous?.extras?.filter((item): item is Extract<SentAttachment, { kind: "image" }> => item.kind === "image") || [];
    const saved = attachments.filter((item): item is Extract<RestoredAttachment, { kind: "image" }> => item.kind === "image");
    if (originals.length !== saved.length) return;
    saved.forEach((attachment, index) => {
      const original = originals[index];
      const artifactId = (attachment as { artifactId?: string }).artifactId;
      if (artifactId && original.data && original.mime === attachment.mime) cacheAttachmentPreview(scope + ":" + artifactId, { mime: original.mime, data: original.data });
    });
  }

  function historyRows(items: import("./protocol.ts").HistoryItem[]): ChatMessage[] {
    return items.map((item, index): ChatMessage => {
      const id = item.id || "history-" + index;
      const scope = { agentId: item.agentId, parentAgentId: item.parentAgentId };
      if (item.kind === "subagent") return { ...item, id: "agent:" + item.agentId };
      if (item.kind === "user") return { ...durableUserRow(item.messageId || id, item.text, item.attachments, item.displayText, item.context), ...scope };
      if (item.kind === "assistant") return { id, kind: "assistant", text: item.text, timestamp: item.timestamp, anchorId: item.anchorId, completed: item.completed, ...scope };
      if (item.status === "unknown") return { ...scope, id, kind: "notice", text: item.name + ": the host could not confirm the outcome. Review the result before repeating this action." };
      return { ...scope, id, kind: "tool", toolUseId: item.toolUseId || (id.startsWith("t:") ? id.slice(2) : id), name: item.name, input: item.input, result: item.result, status: item.status || (item.isError ? "error" : "ok") };
    });
  }

  const chatConv = new Map<string, string>();
  const parentRunning = new Map<string, boolean>();
  const runningChildren = new Map<string, Set<string>>();
  function hasRunningChildren(conversationId: string | undefined) {
    return !!conversationId && !!runningChildren.get(conversationId)?.size;
  }
  function setActivity(conversationId: string | undefined, patch: Partial<{ running: boolean; waiting: boolean }>) {
    if (!conversationId) return;
    setState((s) => {
      const cur = s.chatActivity[conversationId] || { running: false, waiting: false };
      const next = { ...cur, ...patch };
      if (next.running === cur.running && next.waiting === cur.waiting && s.chatActivity[conversationId]) return {};
      return { chatActivity: { ...s.chatActivity, [conversationId]: next } };
    });
  }

  function applySnapshot(snapshot: ConversationSnapshot) {
    chatConv.set(snapshot.chatId, snapshot.conversationId);
    const visible = state.activeChat;
    if (!visible || visible.chatId !== snapshot.chatId || (visible.conversationId && visible.conversationId !== snapshot.conversationId) || (visible.revision ?? 0) > snapshot.revision) return;
    parentRunning.set(snapshot.conversationId, snapshot.state === "busy");
    runningChildren.set(snapshot.conversationId, new Set((snapshot.history || [])
      .filter((item) => item.kind === "subagent" && item.status === "running")
      .map((item) => item.agentId!)));
    setActivity(snapshot.conversationId, { running: snapshot.state === "busy" || hasRunningChildren(snapshot.conversationId), waiting: false });
    for (const queued of snapshot.queue || []) {
      const existing = pendingSends.get(queued.messageId);
      if (existing?.chatId === snapshot.chatId && queued.attachmentDetails) retainSentImagePreviews(snapshot.conversationId, existing.row, queued.attachmentDetails);
      pendingSends.set(queued.messageId, { chatId: snapshot.chatId, row: queued.attachmentDetails ? durableUserRow(queued.messageId, queued.text, queued.attachmentDetails, queued.displayText, queued.context) : existing ? { ...existing.row, text: queued.displayText ?? queued.text } : durableUserRow(queued.messageId, queued.text, [], queued.displayText, queued.context) });
    }
    updateChat(snapshot.chatId, (chat) => {
      if (chat.conversationId && chat.conversationId !== snapshot.conversationId) return chat;
      if ((chat.revision ?? 0) > snapshot.revision) return chat;
      const uncertain = snapshot.recoveryRequired || snapshot.state === "unknown";
      return {
        ...chat, conversationId: snapshot.conversationId, mode: snapshot.mode,
        agent: snapshot.agent, model: snapshot.model, revision: snapshot.revision,
        sessionId: snapshot.sessionId, title: snapshot.title || chat.title,
        effort: snapshot.options?.effort, permissionMode: snapshot.options?.permissionMode,
        transport: snapshot.options?.transport, starting: false, preparing: false,
        state: snapshot.state === "busy" ? "busy" : "idle", queue: snapshot.queue || [],
        queued: snapshot.queue?.length || 0, messages: [
          ...(snapshot.historyTruncated ? [{ id: "history-truncated", kind: "notice" as const, text: "Earlier or longer content is not fully shown in this view." }] : []),
          ...historyRows(snapshot.history || []),
        ],
        pendingSwitch: snapshot.pendingSwitch || null, recoveryRequired: uncertain,
        nativeHistoryUnavailable: snapshot.nativeHistoryUnavailable,
        resumeError: uncertain ? snapshot.recoveryMessage || "The host could not confirm whether the previous work finished. Review the outcome before continuing." : undefined,
      };
    });
    if (state.activeChat?.chatId === snapshot.chatId) setState({
      permissionRequests: (snapshot.permissions || []).map((request) => ({ requestId: request.requestId, chatId: snapshot.chatId, tool: request.tool, input: request.input, description: request.description })),
      questionRequests: (snapshot.questions || []).map((request) => ({ requestId: request.requestId, chatId: snapshot.chatId, questions: request.questions })),
    });
  }

  async function attachOnHost(chatId: string, conversationId: string) {
    if (!client) throw new Error("Not connected to the agent host");
    const reply = await client.request({ type: "chat.attach", chatId, conversationId });
    if (reply.type !== "chat.snapshot") throw new Error("The host did not return the conversation snapshot");
    applySnapshot(reply);
  }

  function onHostMessage(msg: HostMessage) {
    const chat = state.activeChat;
    // All durable host replies carry their current binding/revision, including
    // queue edits and sends. Do not let a late reply roll the binding backward.
    const base = msg as { chatId?: string; revision?: number; conversationId?: string; mode?: ChatMode; agent?: AgentId; model?: string };
    if (base.chatId && typeof base.revision === "number") updateChat(base.chatId, (current) => base.revision! < (current.revision ?? 0) ? current : {
      ...current, revision: base.revision, conversationId: base.conversationId ?? current.conversationId,
      mode: base.mode ?? current.mode, agent: base.agent ?? current.agent, model: base.model ?? current.model,
    });
    const idOf = msg as { chatId?: string; conversationId?: string };
    if (idOf.chatId && idOf.conversationId) chatConv.set(idOf.chatId, idOf.conversationId);
    const convOf = (chatId?: string) => (chatId ? chatConv.get(chatId) : undefined);
    switch (msg.type) {
      case "chat.snapshot":
        applySnapshot(msg);
        break;
      case "chat.switch_pending":
        updateChat(msg.chatId, (current) => msg.revision < (current.revision ?? 0) ? current : { ...current, conversationId: msg.conversationId, mode: msg.mode, agent: msg.agent, model: msg.model, revision: msg.revision, pendingSwitch: msg.pendingSwitch });
        break;
      case "chat.switched":
        updateChat(msg.chatId, (current) => (msg.revision < (current.revision ?? 0) ? current : { ...current, conversationId: msg.conversationId, mode: msg.mode, agent: msg.agent, model: msg.model, revision: msg.revision, sessionId: msg.sessionId, pendingSwitch: null }));
        break;
      case "chat.switch_cancelled":
        updateChat(msg.chatId, (current) => !msg.cancelledOperationId || current.pendingSwitch?.operationId === msg.cancelledOperationId ? { ...current, pendingSwitch: null } : current);
        break;
      case "chat.configured":
        updateChat(msg.chatId, (current) => (msg.revision ?? current.revision ?? 0) < (current.revision ?? 0) ? current : { ...current, model: msg.model, effort: msg.effort, permissionMode: msg.permissionMode, transport: msg.transport });
        break;
      case "chat.event": {
        const conversationId = convOf(msg.chatId);
        if (conversationId && msg.event.type === "subagent") {
          const children = runningChildren.get(conversationId) || new Set<string>();
          if (msg.event.status === "running") children.add(msg.event.agentId);
          else children.delete(msg.event.agentId);
          if (children.size) runningChildren.set(conversationId, children);
          else runningChildren.delete(conversationId);
          setActivity(conversationId, { running: !!parentRunning.get(conversationId) || children.size > 0 });
        }
        if (chat && chat.chatId === msg.chatId) applyEvent(msg.chatId, msg.event);
        break;
      }
      case "chat.state": {
        // Child work can continue while the parent is ready for another message.
        const conversationId = convOf(msg.chatId);
        if (conversationId) parentRunning.set(conversationId, msg.state === "busy");
        setActivity(conversationId, msg.state === "busy" ? { running: true } : { running: hasRunningChildren(conversationId), waiting: false });
        if (chat && chat.chatId === msg.chatId) {
          updateChat(msg.chatId, (c) => ({ ...c, state: msg.state, queued: msg.queued }));
          if (msg.state === "idle") {
            setState((s) => ({
              permissionRequests: s.permissionRequests.filter((r) => r.chatId !== msg.chatId),
              questionRequests: s.questionRequests.filter((r) => r.chatId !== msg.chatId),
            }));
          }
        }
        break;
      }
      case "chat.queue":
        if (chat && chat.chatId === msg.chatId) {
          const items = Array.isArray(msg.items) ? msg.items : [];
          for (const item of items) {
            const pending = pendingSends.get(item.messageId);
            if (pending?.chatId === msg.chatId) {
              if (item.attachmentDetails) retainSentImagePreviews(chat.conversationId || chat.chatId, pending.row, item.attachmentDetails);
              // Host snapshots contain the exact body, including accepted edits.
              // Sync before a following chat.user_message can consume this row.
              pendingSends.set(item.messageId, { ...pending, row: item.attachmentDetails ? durableUserRow(item.messageId, item.text, item.attachmentDetails, item.displayText, item.context) : { ...pending.row, text: item.displayText ?? item.text } });
            }
          }
          updateChat(msg.chatId, (c) => ({ ...c, queue: items }));
        }
        break;
      case "chat.user_message":
        if (chat && chat.chatId === msg.chatId) {
          const entry = pendingSends.get(msg.messageId);
          if (entry?.chatId === msg.chatId && msg.attachments) retainSentImagePreviews(chat.conversationId || chat.chatId, entry.row, msg.attachments);
          pendingSends.delete(msg.messageId);
          updateChat(msg.chatId, (c) => {
            const queue = c.queue.filter((i) => i.messageId !== msg.messageId);
            if (c.messages.some((m) => m.id === "u:" + msg.messageId)) return { ...c, queue };
            const queued = c.queue.find((item) => item.messageId === msg.messageId);
            const row: ChatMessage | undefined = msg.attachments ? durableUserRow(msg.messageId, msg.text ?? entry?.row.text ?? queued?.text ?? "", msg.attachments, msg.displayText, msg.context || queued?.context) : entry?.chatId === c.chatId ? entry.row : msg.text !== undefined ? durableUserRow(msg.messageId, msg.text, [], msg.displayText, msg.context) : queued ? durableUserRow(queued.messageId, queued.text, queued.attachmentDetails, queued.displayText, queued.context) : undefined;
            return row ? { ...c, queue, messages: [...c.messages, row] } : { ...c, queue };
          });
        }
        break;
      case "chat.session":
        if (chat && chat.chatId === msg.chatId) {
          updateChat(msg.chatId, (c) => ({ ...c, sessionId: msg.sessionId, title: msg.title ?? c.title }));
        }
        break;
      case "permission.request":
        if (!chat || chat.chatId !== msg.chatId) setActivity(convOf(msg.chatId), { waiting: true });
        if (chat && chat.chatId === msg.chatId) {
          setState((s) => ({
            permissionRequests: [
              ...s.permissionRequests,
              { requestId: msg.requestId, chatId: msg.chatId, tool: msg.tool, input: msg.input, description: msg.description },
            ],
          }));
        }
        break;
      case "question.request":
        if (!chat || chat.chatId !== msg.chatId) setActivity(convOf(msg.chatId), { waiting: true });
        if (chat && chat.chatId === msg.chatId) {
          setState((s) => ({
            questionRequests: [...s.questionRequests, { requestId: msg.requestId, chatId: msg.chatId, questions: msg.questions }],
          }));
        }
        break;
      case "error":
        // Errors carrying a reqId reject the matching request; others are shown in the chat.
        if (!msg.reqId) {
          if (chat) addMessage(chat.chatId, { id: nextId("er"), kind: "error", text: msg.message });
          else setState({ lastError: msg.message });
        }
        break;
      case "chat.error":
        if (chat && chat.chatId === msg.chatId && !chat.starting) {
          addMessage(chat.chatId, { id: nextId("er"), kind: "error", text: msg.message });
        }
        break;
      default:
        break;
    }
  }

  function onStatus(status: ConnectionStatus, info?: { reconnected?: boolean; reason?: string }) {
    const patch: Partial<ChatState> = { connection: status };
    if (status === "disconnected") {
      // The next authoritative snapshot refreshes parent and child activity.
      patch.chatActivity = {};
      parentRunning.clear();
      runningChildren.clear();
    }
    if (status === "connected") patch.connectionError = null;
    else if (info && info.reason) patch.connectionError = info.reason;
    setState(patch);
    const chat = state.activeChat;
    if (status === "disconnected" && chat && !chat.starting) {
      const promptsExpired = state.permissionRequests.length > 0 || state.questionRequests.length > 0;
      queueControls.clear();
      updateChat(chat.chatId, (c) => ({
        ...c,
        state: "idle",
        queueNotice: undefined,
        messages: [...c.messages, { id: nextId("n"), kind: "notice", text: promptsExpired
          ? "Connection lost. Reconnect to review the pending requests."
          : "Connection to the agent host lost. Reconnecting..." }],
      }));
    }
    if (status === "connected" && info && info.reconnected && chat) {
      void resumeChat(chat);
    }
  }

  async function resumeChat(chat: ActiveChat): Promise<boolean> {
    updateChat(chat.chatId, (c) => ({ ...c, starting: true, resumeError: undefined }));
    try {
      if (chat.conversationId) await attachOnHost(chat.chatId, chat.conversationId);
      else await startOnHost(chat.chatId, chat.sessionId);
      setState({ lastError: null });
      addMessage(chat.chatId, { id: nextId("n"), kind: "notice", text: "Reconnected to the agent host.", action: "resume" });
      return true;
    } catch (err) {
      updateChat(chat.chatId, (c) => ({ ...c, starting: false, resumeError: "Could not restore this chat: " + (err as Error).message }));
      return false;
    }
  }

  async function recoverChat(action: "discard_pending" | "resume_queued" = "resume_queued"): Promise<boolean> {
    const chat = state.activeChat;
    if (!chat?.recoveryRequired || chat.recovering || chat.nativeHistoryUnavailable || !client || state.connection !== "connected") return false;
    updateChat(chat.chatId, (current) => ({ ...current, recovering: true }));
    try {
      const reply = await client.request({ type: "chat.recover", chatId: chat.chatId, action });
      if (reply.type !== "chat.snapshot") throw new Error("The host did not confirm recovery");
      applySnapshot(reply);
      setState({ lastError: null });
      return !state.activeChat?.recoveryRequired;
    } catch (error) {
      setState({ lastError: "Could not confirm recovery. Your draft is kept: " + (error as Error).message });
      return false;
    } finally {
      updateChat(chat.chatId, (current) => ({ ...current, recovering: false }));
    }
  }

  async function retryChat(): Promise<boolean> {
    if (!state.activeChat || state.activeChat.starting || state.connection !== "connected") return false;
    return resumeChat(state.activeChat);
  }

  async function startOnHost(chatId: string, sessionId: string | null) {
    const s = state.settings;
    const binding = state.activeChat?.chatId === chatId ? state.activeChat : null;
    const agent = binding?.agent ?? s.agent;
    const c = client;
    if (!c) throw new Error("Not connected to the agent host");
    const reply = await c.request(
      {
        type: "chat.start",
        chatId,
        folder: binding?.folder ?? s.folder,
        agent,
        sessionId,
        mode: binding?.mode ?? (sessionId ? "native" : s.mode),
        model: binding?.model ?? s.model[agent] ?? "",
        effort: (binding?.effort ?? s.effort[agent]) || undefined,
        permissionMode: binding?.permissionMode ?? s.permissionMode,
        transport: binding?.transport ?? s.transport,
      },
      { match: (m) => (m.type === "chat.started" || m.type === "chat.error") && m.chatId === chatId },
    );
    if (reply.type === "chat.started") {
      updateChat(chatId, (ch) => ({
        ...ch,
        starting: false,
        resumeError: undefined,
        sessionId: reply.sessionId,
        title: reply.title || ch.title,
        conversationId: reply.conversationId ?? ch.conversationId,
        mode: reply.mode ?? ch.mode ?? "native", agent: reply.agent ?? ch.agent,
        model: reply.model ?? ch.model, revision: reply.revision ?? ch.revision ?? 0,
        pendingSwitch: reply.pendingSwitch ?? null,
      }));
      const ch = state.activeChat;
      if (!reply.conversationId && sessionId && ch && ch.chatId === chatId && ch.messages.length === 0) void loadHistory(chatId, sessionId);
    }
  }

  const historyRequested = new Set<string>();
  /** Replays a resumed session's past messages in front of any live rows. Never throws. */
  async function loadHistory(chatId: string, sessionId: string) {
    const c = client;
    if (!c || historyRequested.has(chatId)) return;
    historyRequested.add(chatId);
    const s = state.settings;
    const binding = state.activeChat?.chatId === chatId ? state.activeChat : null;
    try {
      const reply = await c.request({ type: "chat.history", agent: binding?.agent ?? s.agent, folder: binding?.folder ?? s.folder, sessionId });
      if (reply.type !== "chat.history") return;
      const rows: ChatMessage[] = [];
      if (reply.truncated) rows.push({ id: "h-truncated", kind: "notice", text: "Earlier messages not shown" });
      (reply.items || []).forEach((it, i) => {
        const id = "h-" + i;
        if (it.kind === "user") rows.push({ id, kind: "user", text: it.text, attachments: { nodes: 0, names: [], image: false } });
        else if (it.kind === "assistant") rows.push({ id, kind: "assistant", text: it.text, timestamp: it.timestamp, anchorId: it.anchorId, completed: it.completed, agentId: it.agentId, parentAgentId: it.parentAgentId });
        else if (it.kind === "tool") {
          rows.push({
            id,
            kind: "tool",
            toolUseId: id,
            name: it.name,
            input: it.input,
            status: it.isError ? "error" : "ok",
            result: it.result,
          });
        }
      });
      if (rows.length === 0) return;
      // ignored when the active chat changed; updateChat enforces the chatId match
      updateChat(chatId, (ch) => (ch.sessionId === sessionId || !ch.sessionId ? { ...ch, messages: [...rows, ...ch.messages] } : ch));
    } catch {
      // history is best effort; the chat keeps working without it
    }
  }

  function closeActiveChat() {
    const chat = state.activeChat;
    if (!chat) return;
    const scope = chat.draftScope || chat.conversationId || chat.chatId;
    draftsByScope.set(scope, state.draftAttachments);
    dropPending();
    setState({ activeChat: null, permissionRequests: [], questionRequests: [], draftAttachments: [] });
  }

  // ----- plugin messages -----

  function onPluginMessage(m: PluginToUi) {
    if (m.type === "chat/selection") {
      setState({ selection: { editorType: m.editorType, nodes: m.nodes || [] }, selectionImage: null });
    } else if (m.type === "chat/file-key") {
      if (m.fileKey) setState({ pluginFileKey: m.fileKey });
    } else if (m.type === "chat/file-info") {
      // A different file means a different key: forget the previous file's plugin key.
      setState((s) => ({
        fileInfo: m,
        pluginFileKey: m.fileKey || (s.fileInfo && s.fileInfo.figlinkFileId !== m.figlinkFileId ? null : s.pluginFileKey),
      }));
      claimLegacyFileKey();
    } else if (m.type === "chat/selection-image") {
      if (m.data && !m.error) {
        setState({
          selectionImage: { mime: "image/png", data: m.data, width: m.width, height: m.height, nodeIds: m.nodeIds },
        });
      }
    }
    for (const w of [...pluginWaiters]) w(m);
  }

  // ----- actions -----

  async function start(): Promise<void> {
    if (startPromise) return startPromise;
    startPromise = (async () => {
      const b = getBridge();
      unlistenBridge = b.listen(onPluginMessage);
      const waiting = waitPlugin(
        (m): m is Extract<PluginToUi, { type: "chat/storage-value" }> => m.type === "chat/storage-value" && m.key === settingsKey,
        storageTimeoutMs,
      );
      post({ type: "chat/storage-get", key: settingsKey });
      post({ type: "chat/ready" });
      const stored = await waiting;
      if (stored && stored.value && typeof stored.value === "object") {
        const v = { ...stored.value } as Partial<Settings> & { attachShortcut?: unknown };
        delete v.attachShortcut;
        const d = defaultSettings();
        setState({
          settings: {
            ...d,
            ...v,
            mode: v.mode === "managed" ? "managed" : "native",
            model: { ...d.model, ...(v.model || {}) },
            effort: { ...d.effort, ...(v.effort || {}) },
            fileKeys: { ...d.fileKeys, ...(v.fileKeys || {}) },
          },
          settingsLoaded: true,
        });
        claimLegacyFileKey();
      } else {
        setState({ settingsLoaded: true });
      }
    })();
    return startPromise;
  }

  function stop() {
    if (unlistenBridge) unlistenBridge();
    unlistenBridge = null;
    startPromise = null;
  }

  function persistSettings() {
    post({ type: "chat/storage-set", key: settingsKey, value: state.settings });
  }

  function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
    const prev = state.settings[key];
    setState((s) => ({ settings: { ...s.settings, [key]: value } }));
    persistSettings();
    if (key === "folder" && prev !== value) {
      closeActiveChat();
      setState({ folderCheck: null, conversations: [] });
    }
  }

  function setModel(agent: AgentId, model: string) {
    setState((s) => ({ settings: { ...s.settings, model: { ...s.settings.model, [agent]: model } } }));
    persistSettings();
  }
  function setEffort(agent: AgentId, effort: string) {
    setState((s) => ({ settings: { ...s.settings, effort: { ...s.settings.effort, [agent]: effort } } }));
    persistSettings();
  }

  async function connect(url?: string, token?: string): Promise<boolean> {
    await start();
    if (token !== undefined && token !== state.settings.token) setSetting("token", token);
    if (client) client.close();
    const c = o.createClient ? o.createClient() : new HostClient({ WebSocketCtor: o.WebSocketCtor });
    client = c;
    c.onStatus(onStatus);
    c.onMessage(onHostMessage);
    try {
      const hello: HelloInfo = await c.connect(url ?? hostUrl, state.settings.token);
      setState({ agents: hello.agents, hostVersion: hello.hostVersion, folders: hello.folders, lastError: null });
      // A user-triggered reconnect creates a new client, whose hello is not
      // labelled an automatic reconnect. Restore the visible chat explicitly.
      void refreshFigmaToken();
      if (state.activeChat) await resumeChat(state.activeChat);
      return true;
    } catch (err) {
      if (state.connection !== "auth-failed") setState({ connectionError: (err as Error).message });
      return false;
    }
  }

  async function refreshFigmaToken(): Promise<void> {
    if (!client) return;
    try {
      const r = await client.request({ type: "figma.token.status" }, { timeoutMs: 5000 });
      setState({ figmaToken: (r as { present?: boolean }).present ? "present" : "missing" });
    } catch {
      setState({ figmaToken: "unknown" });
    }
  }

  function disconnect() {
    // Disconnect the UI subscription, not the durable conversation.
    if (client) client.close();
    client = null;
    setState({ connection: "disconnected", agents: null, figmaToken: "unknown" });
  }

  async function checkFolder(path: string): Promise<FolderCheck | null> {
    if (!client) return null;
    setState({ folderChecking: true });
    try {
      const r = await client.request({ type: "folder.check", path });
      if (r.type !== "folder.result") return null;
      const result: FolderCheck = { path: r.path, ok: r.ok, error: r.error, sessions: r.sessions };
      if (r.ok) {
        setSetting("folder", r.path);
        setState((s) => ({ folders: s.folders.includes(r.path) ? s.folders : [...s.folders, r.path] }));
      }
      setState({ folderCheck: result, folderChecking: false });
      if (r.ok) await listConversations(r.path);
      return result;
    } catch (err) {
      setState({
        folderChecking: false,
        folderCheck: { path, ok: false, error: (err as Error).message, sessions: { claude: [], codex: [], antigravity: [] } },
      });
      return null;
    }
  }

  async function listFolders(): Promise<string[]> {
    if (!client) return state.folders;
    const r = await client.request({ type: "folders.list" });
    if (r.type === "folders") setState({ folders: r.folders });
    return state.folders;
  }

  async function listModels(agent: AgentId): Promise<Model[]> {
    if (!client) return state.models[agent];
    try {
      const r = await client.request({ type: "models.list", agent });
      if (r.type === "models") setState((s) => ({ models: { ...s.models, [agent]: r.models } }));
    } catch (err) {
      setState({ lastError: (err as Error).message });
    }
    return state.models[agent];
  }

  async function listConversations(folder: string): Promise<ConversationSummary[]> {
    if (!client || state.connection !== "connected") return state.conversations;
    try {
      const reply = await client.request({ type: "conversation.list", folder });
      if (reply.type !== "conversation.list") return [];
      if (state.settings.folder === folder) setState({ conversations: reply.conversations });
      return reply.conversations;
    } catch (error) {
      if (state.settings.folder === folder) setState({ conversations: [], lastError: "Could not load FigLink conversations: " + (error as Error).message });
      return [];
    }
  }

  let chatStartPending = false;
  async function startChat(opts?: { sessionId?: string | null; title?: string; mode?: ChatMode; conversationId?: string; agent?: AgentId; model?: string }): Promise<boolean> {
    if (chatStartPending) return false;
    if (opts?.conversationId && state.activeChat?.conversationId === opts.conversationId && state.connection === "connected") return resumeChat(state.activeChat);
    chatStartPending = true;
    try { return await startChatRequest(opts); }
    finally { chatStartPending = false; }
  }

  async function startChatRequest(opts?: { sessionId?: string | null; title?: string; mode?: ChatMode; conversationId?: string; agent?: AgentId; model?: string }): Promise<boolean> {
    const sessionId = opts && opts.sessionId ? opts.sessionId : null;
    if (!client || state.connection !== "connected") {
      setState({ lastError: "Not connected to the agent host" });
      return false;
    }
    if (!state.settings.folder) {
      setState({ lastError: "Choose a folder first" });
      return false;
    }
    const targetAgent = opts?.agent ?? state.settings.agent;
    await ensureModel(targetAgent);
    const targetModel = opts?.model ?? state.settings.model[targetAgent];
    const savedEffort = state.settings.effort[targetAgent];
    const modelChanged = opts?.model !== undefined && opts.model !== state.settings.model[targetAgent];
    const targetEffort = modelChanged && !state.models[targetAgent].find((model) => model.id === targetModel)?.efforts?.includes(savedEffort) ? "" : savedEffort;
    const targetMode = sessionId ? "native" : opts?.mode ?? state.settings.mode;
    const previousChat = state.activeChat;
    const previousScope = previousChat?.draftScope || previousChat?.conversationId || previousChat?.chatId;
    if (previousScope) draftsByScope.set(previousScope, state.draftAttachments);
    const previousPermissions = state.permissionRequests;
    const previousQuestions = state.questionRequests;
    const chatId = nextId("chat-");
    setState({
      lastError: null,
      permissionRequests: [],
      questionRequests: [],
      activeChat: {
        chatId,
        sessionId,
        mode: targetMode, conversationId: opts?.conversationId,
        draftScope: previousScope || opts?.conversationId || chatId,
        agent: targetAgent, model: targetModel, revision: 0, folder: state.settings.folder,
        effort: targetEffort, permissionMode: state.settings.permissionMode,
        transport: state.settings.transport, pendingSwitch: null,
        title: (opts && opts.title) || "New chat",
        starting: true,
        preparing: false,
        state: "idle",
        queued: 0,
        queue: [],
        messages: [],
        usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
      },
    });
    try {
      if (!client || state.connection !== "connected") throw new Error("Reconnect to the agent host before starting a chat.");
      if (opts?.conversationId) await attachOnHost(chatId, opts.conversationId);
      else await startOnHost(chatId, sessionId);
      const committed = state.activeChat;
      if (committed?.chatId !== chatId) return false;
      const targetScope = committed.conversationId || chatId;
      const carry = !opts?.conversationId && previousScope && previousScope !== targetScope ? previousScope : undefined;
      if (previousScope) draftsByScope.set(previousScope, carry ? [] : state.draftAttachments);
      const targetDrafts = opts?.conversationId && targetScope !== previousScope ? draftsByScope.get(targetScope) || [] : state.draftAttachments;
      updateChat(chatId, (current) => ({ ...current, draftScope: targetScope, carryDraftFrom: carry }));
      setState({ draftAttachments: targetDrafts });
      if (previousChat && previousChat.chatId !== chatId) {
        // Keep the previous chat subscribed so it keeps running and reporting its status in the background.
        if (previousChat.conversationId && (previousPermissions.length > 0 || previousQuestions.length > 0)) setActivity(previousChat.conversationId, { waiting: true });
      }
      dropPending((id) => id === chatId);
      return true;
    } catch (err) {
      if (state.activeChat && state.activeChat.chatId === chatId) {
        setState({
          activeChat: previousChat,
          permissionRequests: state.connection === "connected" ? previousPermissions : [],
          questionRequests: state.connection === "connected" ? previousQuestions : [],
          lastError: "Could not start the chat: " + (err as Error).message,
        });
        if (previousChat?.conversationId && state.connection === "connected") {
          try { await attachOnHost(previousChat.chatId, previousChat.conversationId); } catch { /* original remains visible for explicit recovery */ }
        }
      }
      return false;
    }
  }

  function summarize(attachments: RestoredAttachment[]): AttachmentSummary {
    const nodes = attachments.filter((a) => a.kind === "node");
    return {
      nodes: nodes.length,
      names: nodes.map((n) => (n.kind === "node" ? n.name : "")),
      // pictures are shown from the message extras, not from the live selection
      image: false,
    };
  }

  function baseName(path: string): string {
    const parts = path.split(/[\\/]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : path;
  }

  function toBase64(bytes: Uint8Array): string {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  function addDraft(d: DraftAttachment) {
    setState((s) => ({ draftAttachments: [...s.draftAttachments, d], attachError: null }));
  }

  /** Which user turn a message belongs to (1-based): its own number for a user message, the prompt it answered for a reply. Unknown when earlier history is not shown. */
  function quoteTurn(messageId: string | undefined): number | undefined {
    const rows = state.activeChat?.messages;
    if (!messageId || !rows || rows.some((row) => row.id === "history-truncated" || row.id === "h-truncated")) return undefined;
    const at = rows.findIndex((row) => row.id === messageId);
    if (at < 0) return undefined;
    const turn = rows.slice(0, at + 1).filter((row) => row.kind === "user").length;
    return turn > 0 ? turn : undefined;
  }

  function addQuote(speaker: "user" | "agent", text: string, messageId?: string) {
    const t = normalizeQuote(text);
    if (!t || state.draftAttachments.some((d) => d.kind === "quote" && d.speaker === speaker && d.text === t && d.messageId === messageId)) return;
    const turn = quoteTurn(messageId);
    addDraft({ id: nextId("d"), kind: "quote", speaker, text: t, ...(messageId ? { messageId } : {}), ...(turn ? { turn } : {}), status: "ready" });
  }

  function removeAttachment(id: string) {
    setState((current) => {
      const removed = current.draftAttachments.find(draft => draft.id === id);
      const remaining = current.draftAttachments.filter(draft => draft.id !== id);
      if (removed?.kind !== "node") return { draftAttachments: remaining };
      const nodeIds = new Set(remaining.flatMap(draft => draft.kind === "node" ? [draft.nodeId] : []));
      return { draftAttachments: remaining.filter(draft => draft.kind !== "image" || !draft.fromSelection ||
        (draft.sourceNodeAttachmentId ? remaining.some(node => node.kind === "node" && node.id === draft.sourceNodeAttachmentId) : draft.nodeIds?.some(nodeId => nodeIds.has(nodeId)))) };
    });
  }

  // ----- Figma comments -----

  const commentFileKey = () => effectiveFileKey(state);

  /** Moves the old global key onto the current file once, when no per-file key exists yet. */
  function claimLegacyFileKey() {
    const s = state;
    const id = s.fileInfo?.figlinkFileId;
    if (!id || !s.settingsLoaded || s.pluginFileKey || s.fileInfo?.fileKey || !s.settings.fileKey || Object.keys(s.settings.fileKeys).length > 0) return;
    setState({ settings: { ...s.settings, fileKey: "", fileKeys: { [id]: s.settings.fileKey } } });
    persistSettings();
  }

  /** Remember the file key from a pasted figma.com URL (used when the plugin cannot report it). */
  function setCommentFile(input: string): boolean {
    const key = parseFileKey(input);
    if (!key) {
      setState((s) => ({ comments: { ...s.comments, status: "error", error: "Paste a figma.com file link, for example figma.com/design/<key>/<name>.", needsToken: false } }));
      return false;
    }
    const id = state.fileInfo?.figlinkFileId;
    if (id) setSetting("fileKeys", { ...state.settings.fileKeys, [id]: key });
    else setSetting("fileKey", key);
    return true;
  }

  async function loadComments(): Promise<boolean> {
    const fileKey = commentFileKey();
    const fail = (error: string, needsToken = false) => {
      setState((s) => ({ comments: { ...s.comments, status: "error", error, needsToken } }));
      return false;
    };
    if (!client || state.connection !== "connected") return fail("Not connected to the agent host");
    if (!fileKey) return fail("Paste a link to this Figma file so comments can be loaded.");
    setState((s) => ({ comments: { ...s.comments, status: "loading", error: null, needsToken: false } }));
    try {
      const r = await client.request({ type: "comments.list", fileKey }, { timeoutMs: 20000 });
      if (r.type !== "comments.listed") return fail("Unexpected reply from the agent host");
      setState({ comments: { status: "ready", threads: r.comments || [], error: null, needsToken: false }, figmaToken: "present" });
      return true;
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === "FIGMA_AUTH") void refreshFigmaToken();
      return fail(e.message, e.code === "FIGMA_AUTH");
    }
  }

  function attachComment(thread: CommentThread): boolean {
    const fileKey = commentFileKey();
    if (!fileKey) {
      setState({ attachError: "Paste a link to this Figma file first." });
      return false;
    }
    const id = "comment-" + thread.id;
    if (state.draftAttachments.some((d) => d.id === id)) return true;
    const att = threadToAttachment(thread, fileKey);
    addDraft({ id, kind: "comment", name: att.author, thread: att, status: "ready" });
    return true;
  }

  /** Select and zoom to the layer a comment is pinned to; returns an error text or null. */
  async function selectCommentLayer(nodeId: string): Promise<string | null> {
    const requestId = nextId("comment-node");
    const waiting = waitPlugin(
      (m): m is Extract<PluginToUi, { type: "chat/select-node-result" }> => m.type === "chat/select-node-result" && (!m.requestId || m.requestId === requestId),
      selectionTimeoutMs,
    );
    post({ type: "chat/select-node", nodeId, requestId });
    const r = await waiting;
    if (!r) return "Figma did not answer.";
    return r.ok ? null : r.error || "Could not select that layer.";
  }

  async function navigateToNode(target: NodeTarget): Promise<string | null> {
    const plan = resolveNodeNavigation(target, { fileKey: effectiveFileKey(state), figlinkFileId: state.fileInfo?.figlinkFileId });
    if (plan.kind === "unavailable") return plan.error;
    const requestId = nextId("node");
    if (plan.kind === "external") {
      const waiting = waitPlugin((message): message is Extract<PluginToUi, { type: "chat/open-node-url-result" }> => message.type === "chat/open-node-url-result" && message.requestId === requestId, 5000);
      post({ type: "chat/open-node-url", requestId, url: plan.url });
      const result = await waiting;
      return result?.ok ? null : result?.error || "Figma did not confirm opening that layer. Reopen the updated plugin and try again.";
    }
    const waiting = waitPlugin((message): message is Extract<PluginToUi, { type: "chat/select-node-result" }> => message.type === "chat/select-node-result" && message.requestId === requestId && message.nodeId === plan.nodeId, 5000);
    post({ type: "chat/select-node", requestId, nodeId: plan.nodeId, fileKey: plan.fileKey, figlinkFileId: state.fileInfo?.figlinkFileId });
    const result = await waiting;
    return result?.ok ? null : result?.error || "Figma did not confirm selecting that layer. Reopen the updated plugin and try again.";
  }

  /** Remove one layer from live canvas selection; the plugin supplies the new selection. */
  async function deselectNode(nodeId: string): Promise<string | null> {
    if (!nodeId) return "Choose a selected layer first.";
    const waiting = waitPlugin(
      (m): m is Extract<PluginToUi, { type: "chat/deselect-node-result" }> => m.type === "chat/deselect-node-result" && m.nodeId === nodeId,
      selectionTimeoutMs,
    );
    post({ type: "chat/deselect-node", nodeId });
    const result = await waiting;
    if (!result) return "Figma did not confirm the selection change. Try again.";
    return result.ok ? null : result.error || "Could not deselect that layer.";
  }

  /** Fetch only the image the user is inspecting; conversation snapshots keep durable references. */
  async function loadAttachmentPreview(artifactId: string, expectedConversationId?: string): Promise<{ mime: string; data: string }> {
    const chat = state.activeChat;
    if (!chat || expectedConversationId && expectedConversationId !== (chat.conversationId || chat.chatId)) throw new Error("Open this conversation to preview its attachment.");
    const key = (chat.conversationId || chat.chatId) + ":" + artifactId;
    const cached = attachmentPreviews.get(key);
    if (cached) {
      attachmentPreviews.delete(key);
      attachmentPreviews.set(key, cached);
      return cached;
    }
    const pending = pendingAttachmentPreviews.get(key);
    if (pending) return pending;
    const host = client;
    if (!host || state.connection !== "connected") throw new Error("Reconnect to preview this attachment.");
    const request = (async () => {
      const reply = await host.request({ type: "chat.attachment_preview", chatId: chat.chatId, artifactId }, { timeoutMs: 30000 });
      if (reply.type !== "chat.attachment_preview" || reply.chatId !== chat.chatId || reply.artifactId !== artifactId || !reply.mime.startsWith("image/") || !reply.data) throw new Error("The host did not return an image preview.");
      const preview = { mime: reply.mime, data: reply.data };
      cacheAttachmentPreview(key, preview);
      return preview;
    })();
    pendingAttachmentPreviews.set(key, request);
    try { return await request; }
    finally { pendingAttachmentPreviews.delete(key); }
  }

  /** Opens the host's native file dialog; picked files become `file` attachments with their real local path. */
  async function pickFiles(): Promise<number> {
    if (!client || state.connection !== "connected") {
      setState({ attachError: "Not connected to the agent host" });
      return 0;
    }
    setState({ attachError: null });
    try {
      const r = await client.request(
        { type: "file.pick", folder: state.settings.folder || undefined },
        { timeoutMs: 125000, match: (m) => m.type === "file.picked" },
      );
      if (r.type !== "file.picked") return 0;
      if (r.error) {
        setState({ attachError: r.error });
        return 0;
      }
      if (r.cancelled) return 0;
      let added = 0;
      for (const path of r.paths) {
        if (state.draftAttachments.some((d) => d.kind === "file" && d.path === path)) continue;
        addDraft({ id: nextId("d"), kind: "file", name: baseName(path), path, status: "ready" });
        added++;
      }
      return added;
    } catch (err) {
      setState({ attachError: (err as Error).message });
      return 0;
    }
  }

  /** Pasted or dropped file: small images go inline, everything else is uploaded to the host. */
  async function attachPastedFile(file: File): Promise<boolean> {
    if (file.size > MAX_UPLOAD_BYTES) {
      setState({ attachError: `${file.name || "File"} is larger than 25 MB and was not attached.` });
      return false;
    }
    const mime = file.type || "application/octet-stream";
    const name = file.name || (mime.startsWith("image/") ? "pasted-image." + (mime.split("/")[1] || "png") : "pasted-file");
    let data: string;
    try {
      data = toBase64(new Uint8Array(await file.arrayBuffer()));
    } catch (err) {
      setState({ attachError: "Could not read the file: " + (err as Error).message });
      return false;
    }
    if (mime.startsWith("image/") && file.size <= MAX_INLINE_IMAGE_BYTES) {
      addDraft({ id: nextId("d"), kind: "image", name, mime, data, size: file.size, status: "ready" });
      return true;
    }
    if (!client || state.connection !== "connected") {
      setState({ attachError: "Not connected to the agent host" });
      return false;
    }
    const id = nextId("d");
    addDraft({ id, kind: "file", name, size: file.size, status: "uploading" });
    try {
      const r = await client.request(
        { type: "file.upload", name, mime, data },
        { timeoutMs: 60000, match: (m) => m.type === "file.uploaded" },
      );
      if (r.type !== "file.uploaded") throw new Error("Unexpected reply from the host");
      setState((s) => ({
        draftAttachments: s.draftAttachments.map((d) =>
          d.id === id && d.kind === "file" ? { ...d, path: r.path, name: r.name || d.name, size: r.size, status: "ready" } : d,
        ),
      }));
      return true;
    } catch (err) {
      removeAttachment(id);
      setState({ attachError: `Could not upload ${name}: ${(err as Error).message}` });
      return false;
    }
  }

  const pendingSelectionImages = new Set<string>();

  /** Attach each captured layer with its own source identity and screenshot. */
  async function attachSelection(): Promise<boolean> {
    const sourceChat = state.activeChat;
    const sourceScope = sourceChat?.draftScope || sourceChat?.conversationId || sourceChat?.chatId;
    const nodes = state.selection.nodes.map(node => ({ ...node }));
    if (nodes.length === 0) {
      setState({ attachError: "Select a layer in Figma first." });
      return false;
    }
    if (nodes.length > MAX_SELECTION_CHIPS) {
      setState({ attachError: "Select fewer layers to attach their details and screenshots together." });
      return false;
    }
    const fileInfo = state.fileInfo;
    const fileKey = effectiveFileKey(state) || undefined;
    const figlinkFileId = fileInfo?.figlinkFileId;
    const sourceKey = (nodeId: string, fileId?: string, key?: string) => `${fileId || key || ""}:${nodeId}`;
    const chips: Extract<DraftAttachment, { kind: "node" }>[] = nodes.map((n) => ({
      id: nextId("d"),
      kind: "node",
      name: n.name,
      nodeId: n.id,
      nodeType: n.type,
      width: n.width,
      height: n.height,
      parent: n.parent,
      fileKey, figlinkFileId, pageId: fileInfo?.pageId, editorType: fileInfo?.editorType,
      status: "ready",
    }));
    const existing = state.draftAttachments.filter((draft): draft is Extract<DraftAttachment, { kind: "node" }> => draft.kind === "node");
    const existingBySource = new Map(existing.map(draft => [sourceKey(draft.nodeId, draft.figlinkFileId, draft.fileKey), draft]));
    const additions = chips.filter(draft => !existingBySource.has(sourceKey(draft.nodeId, draft.figlinkFileId, draft.fileKey)));
    const relevant = chips.map(draft => existingBySource.get(sourceKey(draft.nodeId, draft.figlinkFileId, draft.fileKey)) || draft);
    const hasScreenshot = (node: Extract<DraftAttachment, { kind: "node" }>) => state.draftAttachments.some(draft => draft.kind === "image" && draft.fromSelection &&
      (draft.sourceNodeAttachmentId ? draft.sourceNodeAttachmentId === node.id : draft.nodeIds?.[0] === node.nodeId && !node.figlinkFileId && !node.fileKey));
    const capture = relevant.filter(node => !pendingSelectionImages.has(node.id) && !hasScreenshot(node));
    if (!additions.length && !capture.length) return true;
    // Each layer consumes a detail slot and an image slot. Keep the host's
    // 30-item limit visible instead of accepting a draft that cannot be sent.
    if (state.draftAttachments.filter(draft => draft.kind !== "more").length + additions.length + capture.length + pendingSelectionImages.size > MAX_MESSAGE_ATTACHMENTS) {
      setState({ attachError: "These layers and screenshots exceed the 30-attachment message limit. Attach up to 15 layers at a time, or remove other attachments." });
      return false;
    }
    setState((current) => ({ draftAttachments: [...current.draftAttachments, ...additions], attachError: null }));
    if (!capture.length) return true;
    const requestId = nextId("selection");
    for (const node of capture) pendingSelectionImages.add(node.id);
    setState(current => ({ draftAttachments: current.draftAttachments.map(draft => draft.kind === "node" && capture.some(node => node.id === draft.id) ? { ...draft, capturing: true, captureError: undefined } : draft) }));
    const waiting = waitPlugin(
      (message): message is Extract<PluginToUi, { type: "chat/selection-image" }> => message.type === "chat/selection-image" && message.requestId === requestId,
      Math.min(60000, selectionTimeoutMs * capture.length),
    );
    post({ type: "chat/export-selection", requestId, nodeIds: capture.map(node => node.nodeId) });
    const img = await waiting;
    for (const node of capture) pendingSelectionImages.delete(node.id);
    // A chat switch saves these same draft IDs in its scope cache. Finish the
    // source scope, never append its late screenshots to the newly open chat.
    const isCurrent = capture.some(node => state.draftAttachments.some(draft => draft.id === node.id));
    const targetDrafts = isCurrent ? state.draftAttachments : sourceScope ? draftsByScope.get(sourceScope) || [] : [];
    // Draft identity prevents a late export from attaching to another session
    // or to a selection that was removed while its screenshot was exporting.
    const retained = capture.filter(node => targetDrafts.some(draft => draft.id === node.id && draft.kind === "node"));
    if (!retained.length) return true;
    const images = img?.images || (img?.data && !img.error ? [{ data: img.data, mime: img.mime || "image/png", width: img.width, height: img.height, nodeIds: [img.nodeIds?.[0] || capture[0].nodeId] }] : []);
    const errors: string[] = [];
    const nodeErrors = new Map<string, string>();
    const drafts: DraftAttachment[] = [];
    let totalBytes = targetDrafts.reduce((sum, draft) => sum + ((draft.kind === "image" || draft.kind === "file") ? draft.size || 0 : 0), 0);
    for (const node of retained) {
      const image = images.find(image => image.nodeIds?.length === 1 && image.nodeIds[0] === node.nodeId && image.data);
      const failure = img?.errors?.find(error => error.nodeId === node.nodeId)?.error;
      if (!image) { const error = `${node.name}: ${failure || img?.error || (img ? "No screenshot was returned. Reopen the updated plugin and retry." : "Screenshot capture timed out. Try attaching this layer again.")}`; errors.push(error); nodeErrors.set(node.id, error); continue; }
      const size = Math.floor(image.data.replace(/=+$/, "").length * 3 / 4);
      if (targetDrafts.filter(draft => draft.kind !== "more").length + drafts.length >= MAX_MESSAGE_ATTACHMENTS) { const error = `${node.name}: the message already has 30 attachments.`; errors.push(error); nodeErrors.set(node.id, error); continue; }
      if (totalBytes + size > MAX_UPLOAD_BYTES) { const error = `${node.name}: screenshots and files would exceed the 25 MB message limit.`; errors.push(error); nodeErrors.set(node.id, error); continue; }
      totalBytes += size;
      drafts.push({ id: nextId("d"), kind: "image", name: `${node.name || "Selection"}.png`, mime: image.mime, data: image.data, size,
        status: "ready", width: image.width, height: image.height, nodeIds: [node.nodeId], fromSelection: true, sourceNodeAttachmentId: node.id });
    }
    const finishDrafts = (existing: DraftAttachment[]): DraftAttachment[] => [...existing.map(draft => draft.kind === "node" && capture.some(node => node.id === draft.id)
      ? { ...draft, capturing: false, captureError: nodeErrors.get(draft.id) } : draft), ...drafts];
    if (isCurrent) setState(current => ({ draftAttachments: finishDrafts(current.draftAttachments), attachError: errors.length ? "Layer details are attached. Some screenshots are missing: " + errors.join("; ") : null }));
    else if (sourceScope) draftsByScope.set(sourceScope, finishDrafts(targetDrafts));
    return true;
  }

  function resizeWindow(width: number, height: number) {
    const size = clampWindowSize(width, height);
    post({ type: "chat/resize", width: size.width, height: size.height });
    return size;
  }

  /** Make sure the agent has a model: Claude defaults to sonnet; other agents adopt their first listed model. */
  async function ensureModel(agent: AgentId) {
    if (state.settings.model[agent]) return;
    if (agent === "claude") {
      setModel("claude", "sonnet");
      return;
    }
    const list = state.models[agent].length ? state.models[agent] : await listModels(agent);
    if (list.length > 0 && !state.settings.model[agent]) setModel(agent, list[0].id);
  }

  /**
   * Change model, reasoning, permissions or transport. Saved as the default and, when a chat is active, sent as
   * `chat.configure` (the host applies it from the next turn). Changing the agent is `setAgent`.
   */
  function configureChat(patch: { model?: string; effort?: string; permissionMode?: PermissionMode; transport?: Transport }) {
    const active = state.activeChat;
    const agent = active?.agent ?? state.settings.agent;
    if (active?.pendingSwitch || active?.starting || active?.recoveryRequired) return;
    if (patch.model !== undefined && active && patch.model !== (active.model ?? state.settings.model[agent])) {
      void requestModelChange(agent, patch.model);
      return;
    }
    const next = { ...state.settings, model: { ...state.settings.model }, effort: { ...state.settings.effort } };
    const configuration: { effort?: string; permissionMode?: PermissionMode; transport?: Transport } = {};
    if (patch.model !== undefined && !active) next.model[agent] = patch.model;
    if (patch.effort !== undefined) { next.effort[agent] = patch.effort; configuration.effort = patch.effort; }
    if (patch.permissionMode !== undefined) { next.permissionMode = patch.permissionMode; configuration.permissionMode = patch.permissionMode; }
    if (patch.transport !== undefined) { next.transport = patch.transport; configuration.transport = patch.transport; }
    setState({ settings: next });
    persistSettings();
    if (active && client && Object.keys(configuration).length) {
      void client.request({ type: "chat.configure", chatId: active.chatId, ...configuration }).catch((error) => {
        if (state.activeChat?.chatId === active.chatId) setState({ lastError: "Could not update this chat: " + (error as Error).message });
      });
    }
  }

  let modelChangePending = false;
  async function requestModelChange(agent: AgentId, model: string): Promise<boolean> {
    const chat = state.activeChat;
    if (!chat) {
      setSetting("agent", agent);
      setModel(agent, model);
      return true;
    }
    if (chat.agent === agent && chat.model === model) return true;
    if (modelChangePending || chat.pendingSwitch || chat.starting || chat.preparing || chat.recoveryRequired || state.connection !== "connected" || !client) {
      setState({ lastError: "Reconnect or finish the pending transition before changing models. Your chat is kept." });
      return false;
    }
    modelChangePending = true;
    try {
      if ((chat.mode ?? "native") === "native") {
        if (chat.state === "busy" || chat.queue.length || state.permissionRequests.some((request) => request.chatId === chat.chatId) || state.questionRequests.some((request) => request.chatId === chat.chatId)) {
          setState({ lastError: "Finish or stop the current work before starting a new native session." });
          return false;
        }
        return await startChat({ sessionId: null, mode: "native", agent, model });
      }
      if (!chat.conversationId) {
        setState({ lastError: "The host has not supplied this conversation's identity. Reconnect before switching." });
        return false;
      }
      const operationId = newMessageId();
      updateChat(chat.chatId, (current) => ({ ...current, pendingSwitch: { operationId, agent, model, status: "pending" } }));
      try {
        const reply = await client.request({ type: "chat.switch", chatId: chat.chatId, operationId, expectedRevision: chat.revision ?? 0, agent, model });
        if (reply.type !== "chat.switched" && reply.type !== "chat.switch_pending") throw new Error("The host did not acknowledge the switch");
        setState({ lastError: null });
        return true;
      } catch (error) {
        // A lost acknowledgment is uncertain; inspect the durable operation via
        // attach rather than sending a second switch with a new identity.
        let reconciled = false;
        if (state.connection === "connected") {
          try { await attachOnHost(chat.chatId, chat.conversationId); reconciled = true; } catch { /* pending remains blocked until reconnect */ }
        }
        const current = state.activeChat;
        if (reconciled && current?.chatId === chat.chatId && (current.pendingSwitch?.operationId === operationId || (current.agent === agent && current.model === model))) return true;
        setState({ lastError: "Could not switch models. Your chat is kept: " + (error as Error).message });
        return false;
      }
    } finally {
      modelChangePending = false;
    }
  }

  async function cancelSwitch(): Promise<boolean> {
    const chat = state.activeChat;
    if (!chat?.pendingSwitch || chat.cancellingSwitch || !chat.conversationId || !client || state.connection !== "connected") return false;
    updateChat(chat.chatId, (current) => ({ ...current, cancellingSwitch: true }));
    try {
      const reply = await client.request({ type: "chat.cancel_switch", chatId: chat.chatId, operationId: newMessageId(), targetOperationId: chat.pendingSwitch.operationId });
      if (reply.type !== "chat.switch_cancelled") throw new Error("The host did not confirm cancellation");
      setState({ lastError: null });
      return true;
    } catch (error) {
      if (state.connection === "connected") {
        try { await attachOnHost(chat.chatId, chat.conversationId); } catch { /* authoritative recovery awaits reconnect */ }
      }
      setState({ lastError: "Could not cancel the model switch: " + (error as Error).message });
      return false;
    } finally {
      updateChat(chat.chatId, (current) => ({ ...current, cancellingSwitch: false }));
    }
  }

  async function setAgent(agent: AgentId): Promise<boolean> {
    if (!state.activeChat) { setSetting("agent", agent); await ensureModel(agent); return true; }
    await ensureModel(agent);
    return requestModelChange(agent, state.settings.model[agent] || "");
  }

  async function send(text: string, opts?: { steer?: boolean; attachmentPositions?: { id: string; offset: number }[]; displayText?: string }): Promise<boolean> {
    const body = text.trim();
    const displayText = opts?.displayText;
    if (displayText !== undefined && (displayText.trim() !== body || displayText.length > body.length + 65536)) {
      setState({ attachError: "The message layout changed. Keep your draft and try sending again." });
      return false;
    }
    const displayLength = (displayText ?? body).length;
    if (!client || state.connection !== "connected") {
      setState({ lastError: "Reconnect to send this message. Your draft is kept." });
      return false;
    }
    const drafts = state.draftAttachments;
    if (drafts.some((d) => d.kind === "file" && d.status === "uploading")) {
      setState({ attachError: "Wait for the uploads to finish." });
      return false;
    }
    if (!body && !drafts.some((d) => d.kind !== "more")) return false;
    if (!state.activeChat) {
      const ok = await startChat({ sessionId: null });
      if (!ok) return false;
    }
    const chat = state.activeChat;
    if (!chat || !client || chat.starting || chat.preparing || chat.resumeError || chat.pendingSwitch || chat.recoveryRequired || state.draftAttachments.some(draft => draft.kind === "node" && draft.capturing)) return false;
    const chatId = chat.chatId;
    updateChat(chatId, (c) => ({ ...c, preparing: true }));
    const attachments: Attachment[] = [];
    const positions = new Map((opts?.attachmentPositions || []).filter(position => Number.isFinite(position.offset)).map(position => [position.id, Math.min(displayLength, Math.max(0, Math.floor(position.offset)))]));
    const tokenOrder = new Map((opts?.attachmentPositions || []).map((position, index) => [position.id, index]));
    const attachmentOrder = new Map<Attachment, number>();
    const placement = (draft: DraftAttachment) => positions.has(draft.id) ? { inlineOffset: positions.get(draft.id)! } : {};
    const addAttachment = (draft: DraftAttachment, attachment: Attachment) => {
      attachments.push(attachment);
      attachmentOrder.set(attachment, tokenOrder.get(draft.id) ?? Infinity);
    };
    if (!state.activeChat || state.activeChat.chatId !== chatId) return false; // chat ended meanwhile
    // Selection layers first, then everything else in the order the user added it.
    for (const d of drafts) {
      if (d.kind === "node") {
        addAttachment(d, { kind: "node", id: d.nodeId, name: d.name, type: d.nodeType, width: d.width, height: d.height, parent: d.parent,
          fileKey: d.fileKey, figlinkFileId: d.figlinkFileId, pageId: d.pageId, editorType: d.editorType, ...placement(d) });
      }
    }
    for (const d of drafts) {
      if (d.kind === "image") {
        addAttachment(d, { kind: "image", name: d.name, mime: d.mime, data: d.data, width: d.width, height: d.height, nodeIds: d.nodeIds, ...placement(d) });
      } else if (d.kind === "file" && d.path) {
        addAttachment(d, { kind: "file", path: d.path, name: d.name, size: d.size, ...placement(d) });
      } else if (d.kind === "comment") {
        addAttachment(d, { ...d.thread, ...placement(d) });
      } else if (d.kind === "quote") {
        addAttachment(d, { kind: "quote", id: d.id, speaker: d.speaker, text: d.text, ...(d.messageId ? { messageId: d.messageId } : {}), ...(d.turn ? { turn: d.turn } : {}), ...placement(d) });
      }
    }
    // Stable ties preserve adjacent chips at the same text offset in composer order.
    attachments.sort((a, b) => (attachmentOrder.get(a) ?? Infinity) - (attachmentOrder.get(b) ?? Infinity));
    const sendScope = chat.conversationId || chatId;
    const fingerprint = JSON.stringify([sendScope, body, displayText, drafts.map((draft) => draft.id), opts?.attachmentPositions || [], !!opts?.steer]);
    const attempts = uncertainSends.get(sendScope) || new Map<string, Extract<ClientMessage, { type: "chat.send" }>>();
    uncertainSends.set(sendScope, attempts);
    const previousAttempt = attempts.get(fingerprint);
    const host = client;
    const payload: Extract<ClientMessage, { type: "chat.send" }> = previousAttempt
      ? { ...previousAttempt, chatId }
      : { type: "chat.send", chatId, text: body, ...(displayText !== undefined ? { displayText } : {}), attachments, context: buildContext(), messageId: newMessageId(), ...(chat.state === "busy" && opts?.steer ? { steer: true } : {}) };
    attempts.set(fingerprint, payload);
    const messageId = payload.messageId!;
    const row = durableUserRow(messageId, payload.text, payload.attachments, payload.displayText, payload.context);
    // Dispatch can arrive before the awaited acknowledgment continuation. The
    // row is registered first, but is rendered only when the host dispatches it.
    pendingSends.set(messageId, { chatId, row });
    try {
      const reply = await host.request(payload);
      if (reply.type !== "chat.accepted" || reply.messageId !== messageId || reply.chatId !== chatId) throw new Error("The host did not confirm durable acceptance");
      attempts.delete(fingerprint);
      if (!attempts.size) uncertainSends.delete(sendScope);
      updateChat(chatId, (current) => ({ ...current, preparing: false, queueNotice: undefined }));
      if (state.activeChat?.messages.some((message) => message.id === row.id)) pendingSends.delete(messageId);
    } catch (error) {
      // Timeout/drop is uncertain. Retain this exact payload and ID for a
      // deliberate retry; the durable host receipt prevents a second execution.
      if ((error as { code?: string }).code) {
        pendingSends.delete(messageId);
        attempts.delete(fingerprint);
        if (!attempts.size) uncertainSends.delete(sendScope);
      }
      updateChat(chatId, (current) => ({ ...current, preparing: false }));
      setState({ lastError: "The host did not confirm this message. Your draft is kept. Reconnect or retry to recover its receipt." });
      return false;
    }
    const sentIds = new Set(drafts.map((d) => d.id));
    setState((s) => ({ draftAttachments: s.draftAttachments.filter((d) => !sentIds.has(d.id)), attachError: null, lastError: null }));
    return true;
  }

  async function sendControl(kind: "steer" | "cancel" | "edit", messageId: string, text?: string, expectedText?: string): Promise<boolean> {
    const chat = state.activeChat;
    const host = client;
    if (!chat) return false;
    if (!host || state.connection !== "connected") {
      setQueueNotice(chat.chatId, "Reconnect before changing queued messages. Your edit is kept.");
      return false;
    }
    const item = chat.queue.find((i) => i.messageId === messageId);
    if (!item) {
      setQueueNotice(chat.chatId, "That message is no longer queued. Your edit was not sent.");
      return false;
    }
    const key = `${chat.chatId}:${messageId}`;
    if (queueControls.has(key)) {
      setQueueNotice(chat.chatId, "Wait for the previous change to this message to finish.");
      return false;
    }
    if (kind === "edit" && (typeof text !== "string" || (!text.trim() && !item.attachments))) {
      setQueueNotice(chat.chatId, "Enter a message, or cancel it to remove it from the queue.");
      return false;
    }
    if (kind === "edit" && expectedText !== undefined && expectedText !== item.text) {
      setQueueNotice(chat.chatId, "That queued message changed. Review its current text before saving again.");
      return false;
    }
    const control = {};
    queueControls.set(key, control);
    setQueueNotice(chat.chatId, undefined);
    try {
      const reply = await host.request(
        kind === "steer"
          ? { type: "chat.steer", chatId: chat.chatId, messageId }
          : kind === "cancel"
            ? { type: "chat.cancel_queued", chatId: chat.chatId, messageId }
            : { type: "chat.edit_queued", chatId: chat.chatId, messageId, text: text!, expectedText: expectedText ?? item.text },
      );
      // HostClient applies the same reply through onHostMessage before this
      // continuation. Do not replay an older ack over a newer dispatch snapshot.
      if (state.activeChat?.chatId !== chat.chatId || client !== host || queueControls.get(key) !== control) return false;
      if (reply.type !== "chat.queue" || reply.chatId !== chat.chatId) {
        setQueueNotice(chat.chatId, "The host did not confirm this change. Your edit is kept.");
        return false;
      }
      const confirmed = reply.items.find((queued) => queued.messageId === messageId);
      if ((kind === "cancel" && confirmed) || (kind === "edit" && confirmed?.text !== text) || (kind === "steer" && reply.items[0]?.messageId !== messageId)) {
        setQueueNotice(chat.chatId, "The host did not confirm this change. Review the queue before trying again.");
        return false;
      }
      if (kind === "cancel") pendingSends.delete(messageId);
      return true;
    } catch (error) {
      if (state.activeChat?.chatId === chat.chatId && client === host && queueControls.get(key) === control) {
        const message = error instanceof Error ? error.message : "Could not reach the agent host.";
        setQueueNotice(chat.chatId, /timed out|connection|closed|connected/i.test(message)
          ? "The host did not confirm this change. Your edit is kept; review the queue when connected."
          : message);
      }
      return false;
    } finally {
      if (queueControls.get(key) === control) queueControls.delete(key);
    }
  }

  /** Send a queued message next, allowing active tools to finish before interruption. */
  function steerQueued(messageId: string): Promise<boolean> {
    return sendControl("steer", messageId);
  }

  /** Remove a queued message before it is sent. */
  function cancelQueued(messageId: string): Promise<boolean> {
    return sendControl("cancel", messageId);
  }

  /** Replace only the text of a waiting message, after the host confirms it is still queued. */
  function editQueued(messageId: string, text: string, expectedText?: string): Promise<boolean> {
    return sendControl("edit", messageId, text, expectedText);
  }

  function buildContext(): FileContext {
    const info = state.fileInfo;
    const key = effectiveFileKey(state);
    const ctx: FileContext = { fileName: info ? info.fileName : "Unknown file" };
    if (key) ctx.fileKey = key;
    if (info) {
      if (info.figlinkFileId) ctx.figlinkFileId = info.figlinkFileId;
      if (info.editorType) ctx.editorType = info.editorType;
      if (info.page) ctx.page = info.page;
    } else if (state.selection.editorType === "figma" || state.selection.editorType === "figjam") {
      ctx.editorType = state.selection.editorType;
    }
    ctx.selectionCount = state.selection.nodes.length;
    return ctx;
  }

  function abort() {
    const chat = state.activeChat;
    if (!chat || !client) return;
    try {
      client.send({ type: "chat.abort", chatId: chat.chatId });
    } catch (err) {
      addMessage(chat.chatId, { id: nextId("er"), kind: "error", text: (err as Error).message });
    }
  }

  // Keep the same receipt key after a dropped reply so retry cannot create another fork.
  const forkOperations = new Map<string, { operationId: string; pending: boolean }>();
  async function readForkStorage(key: string): Promise<unknown> {
    const waiting = waitPlugin((message): message is Extract<PluginToUi, { type: "chat/storage-value" }> => message.type === "chat/storage-value" && message.key === key, storageTimeoutMs);
    post({ type: "chat/storage-get", key });
    const reply = await waiting;
    if (!reply || reply.type !== "chat/storage-value") throw new Error("Could not read the saved fork request. No new fork was sent.");
    return reply.value;
  }
  async function writeForkStorage(key: string, value: unknown): Promise<void> {
    const expected = JSON.stringify(value);
    const waiting = waitPlugin((message): message is Extract<PluginToUi, { type: "chat/storage-value" }> => message.type === "chat/storage-value" && message.key === key && JSON.stringify(message.value) === expected, storageTimeoutMs);
    post({ type: "chat/storage-set", key, value });
    // Read back also supports bridges which acknowledge writes through a subsequent get.
    post({ type: "chat/storage-get", key });
    if (!await waiting) throw new Error("Could not confirm the saved fork request. Retry to check the same request.");
  }
  async function forkMessage(messageId: string): Promise<boolean> {
    const source = state.activeChat;
    const message = source?.messages.find((row) => row.id === messageId);
    const host = client;
    if (!source || !host || state.connection !== "connected") {
      setState({ lastError: "Reconnect to the agent host before forking a reply." });
      return false;
    }
    if (source.forkingMessageId) return false;
    if (source.starting || source.resumeError || source.pendingSwitch) {
      updateChat(source.chatId, (chat) => ({ ...chat, forkError: "Restore this conversation or finish its pending switch before forking." }));
      return false;
    }
    if (!source.conversationId || message?.kind !== "assistant" || message.agentId || !message.anchorId || message.completed !== true) {
      updateChat(source.chatId, (chat) => ({ ...chat, forkError: "Fork is available for saved, completed replies in the main conversation." }));
      return false;
    }
    const sourceConversationId = source.conversationId;
    const anchorId = message.anchorId;
    const key = JSON.stringify([sourceConversationId, anchorId]);
    const storageKey = settingsKey + ".fork." + sourceConversationId + "." + anchorId;
    let operation = forkOperations.get(key);
    if (operation?.pending) return false;
    if (!operation) {
      operation = { operationId: newMessageId(), pending: false };
      forkOperations.set(key, operation);
    }
    operation.pending = true;
    updateChat(source.chatId, (chat) => ({ ...chat, forkingMessageId: messageId, forkError: undefined }));
    let savedConversationId: string | undefined;
    try {
      const stored = await readForkStorage(storageKey);
      const hostUrl = o.url ?? DEFAULT_HOST_URL;
      if (stored != null) {
        const record = stored as { operationId?: unknown; sourceConversationId?: unknown; anchorId?: unknown; hostUrl?: unknown };
        if (typeof record !== "object" || record.sourceConversationId !== sourceConversationId || record.anchorId !== anchorId || record.hostUrl !== hostUrl || typeof record.operationId !== "string" || !record.operationId || record.operationId.length > 64) {
          throw new Error("The saved fork request could not be verified. No new fork was sent.");
        }
        operation.operationId = record.operationId;
      }
      await writeForkStorage(storageKey, { operationId: operation.operationId, sourceConversationId, anchorId, hostUrl });
      if (client !== host || state.connection !== "connected") throw new Error("Reconnect before checking the saved fork request.");
      const reply = await host.request({ type: "chat.fork", chatId: source.chatId, conversationId: sourceConversationId, anchorId, operationId: operation.operationId });
      if (reply.type !== "chat.forked" || reply.sourceConversationId !== sourceConversationId || reply.anchorId !== anchorId || reply.operationId !== operation.operationId || !reply.conversationId || reply.conversationId === sourceConversationId || reply.mode !== "managed" || reply.sessionId !== null) {
        throw new Error("The host did not confirm a separate fork. Retry to check the same request.");
      }
      savedConversationId = reply.conversationId;
      const chatId = nextId("chat-");
      const snapshot = await host.request({ type: "chat.attach", chatId, conversationId: reply.conversationId });
      if (snapshot.type !== "chat.snapshot" || snapshot.chatId !== chatId || snapshot.conversationId !== reply.conversationId || snapshot.mode !== "managed") {
        throw new Error("The fork was saved, but its conversation could not be opened. Retry to open the same fork.");
      }
      if (client !== host || state.connection !== "connected") throw new Error("The connection changed before the fork could be opened. Retry to open the same fork.");
      await writeForkStorage(storageKey, null);
      forkOperations.delete(key);
      // Opening a completed fork must not replace a chat the user navigated to meanwhile.
      if (state.activeChat?.chatId === source.chatId) {
        const current = state.activeChat;
        const sourceScope = current.draftScope || sourceConversationId;
        draftsByScope.set(sourceScope, state.draftAttachments);
        if (state.permissionRequests.length || state.questionRequests.length) setActivity(sourceConversationId, { waiting: true });
        setState({
          activeChat: { ...current, chatId, conversationId: snapshot.conversationId, mode: "managed", agent: snapshot.agent, model: snapshot.model, revision: 0,
            sessionId: snapshot.sessionId, title: snapshot.title, draftScope: snapshot.conversationId, carryDraftFrom: undefined,
            forkingMessageId: undefined, forkError: undefined, messages: [], queue: [], queued: 0, state: "idle", starting: false, preparing: false,
            usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
          },
          draftAttachments: draftsByScope.get(snapshot.conversationId) || [], permissionRequests: [], questionRequests: [], lastError: null,
        });
        applySnapshot(snapshot);
      }
      void listConversations(source.folder || state.settings.folder);
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : "The host did not confirm the outcome.";
      const message = savedConversationId
        ? "Fork saved (" + savedConversationId + "), but it could not be opened. Retry to open the same fork. " + detail
        : "The fork was not confirmed. Retry to check the same request. " + detail;
      updateChat(source.chatId, (chat) => ({ ...chat, forkError: message }));
      return false;
    } finally {
      operation.pending = false;
      updateChat(source.chatId, (chat) => ({ ...chat, forkingMessageId: undefined }));
    }
  }

  async function newChat(): Promise<boolean> {
    if (state.connection === "connected" && state.settings.folder) {
      const chat = state.activeChat;
      if (chat?.starting || (!chat?.recoveryRequired && (chat?.pendingSwitch || chat?.state === "busy"))) {
        setState({ lastError: "Finish the current work or cancel the pending switch before starting another chat." });
        return false;
      }
      return startChat({ sessionId: null, mode: chat?.mode ?? state.settings.mode, agent: chat?.agent, model: chat?.model });
    }
    setState({ lastError: "Reconnect and choose a project folder before starting a new chat." });
    return false;
  }

  function respondPermission(requestId: string, allow: boolean, message?: string): boolean {
    if (!client || state.connection !== "connected") return false;
    if (!state.permissionRequests.some((request) => request.requestId === requestId && request.chatId === state.activeChat?.chatId)) return false;
    try {
      client.send({ type: "permission.respond", requestId, allow, message });
      setState((s) => ({ permissionRequests: s.permissionRequests.filter((r) => r.requestId !== requestId) }));
      return true;
    } catch {
      setState({ lastError: "The decision was not sent. Reconnect before trying again." });
      return false;
    }
  }

  function respondQuestion(requestId: string, answers: Record<string, string>): boolean {
    if (!client || state.connection !== "connected") return false;
    if (!state.questionRequests.some((request) => request.requestId === requestId && request.chatId === state.activeChat?.chatId)) return false;
    try {
      client.send({ type: "question.respond", requestId, answers });
      setState((s) => ({ questionRequests: s.questionRequests.filter((r) => r.requestId !== requestId) }));
      return true;
    } catch {
      setState({ lastError: "The answer was not sent. Reconnect before trying again." });
      return false;
    }
  }

  const actions = {
    start,
    stop,
    connect,
    disconnect,
    setSetting,
    setModel,
    setEffort,
    setAgent,
    configureChat,
    requestModelChange,
    cancelSwitch,
    attachSelection,
    loadComments,
    refreshFigmaToken,
    attachComment,
    selectCommentLayer,
    navigateToNode,
    deselectNode,
    setCommentFile,
    resizeWindow,
    checkFolder,
    listFolders,
    listModels,
    listConversations,
    startChat,
    send,
    steerQueued,
    cancelQueued,
    editQueued,
    pickFiles,
    loadAttachmentPreview,
    attachPastedFile,
    addQuote,
    removeAttachment,
    abort,
    newChat,
    forkMessage,
    retryChat,
    recoverChat,
    respondPermission,
    respondQuestion,
  };

  return { getState, subscribe, setState, actions };
}

export type ChatStore = ReturnType<typeof createChatStore>;

/** Shared instance used by the UI. Created lazily so importing this module never touches `window`. */
let shared: ChatStore | null = null;
export function getChatStore(): ChatStore {
  if (!shared) shared = createChatStore();
  return shared;
}
