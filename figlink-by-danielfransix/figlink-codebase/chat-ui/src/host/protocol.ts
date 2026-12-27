// Types for the Figlink agent host contract (see agent-host/PROTOCOL.md).

export type AgentId = "claude" | "codex" | "antigravity";
export type ChatMode = "native" | "managed";
export type PendingSwitch = { operationId: string; agent: AgentId; model: string; status: "pending" };
export type ConversationSummary = { conversationId: string; folder: string; mode: ChatMode; agent: AgentId; model: string; revision: number; title: string; status: string; updatedAt: number; sessionId?: string | null };
export type PermissionMode = "manual" | "acceptEdits" | "auto" | "bypassPermissions" | "plan";
export const PERMISSION_MODES: PermissionMode[] = ["manual", "acceptEdits", "auto", "bypassPermissions", "plan"];
export type Transport = "cli" | "mcp";
export type ChatRunState = "idle" | "busy";

export type Session = { id: string; title: string; updatedAt: number; messageCount?: number };
export type Model = { id: string; label: string; efforts?: string[]; description?: string };

export type NodeAttachment = {
  kind: "node";
  id: string;
  name: string;
  type: string;
  width?: number;
  height?: number;
  parent?: string;
  fileKey?: string;
  figlinkFileId?: string;
  pageId?: string;
  editorType?: "figma" | "figjam";
};
export type ImageAttachment = {
  kind: "image";
  name?: string;
  mime: string;
  data: string;
  width?: number;
  height?: number;
  nodeIds?: string[];
};
export type FileAttachment = { kind: "file"; path: string; name: string; size?: number };
export type CommentReply = { author: string; message: string };
export type CommentAttachment = {
  kind: "comment";
  id: string;
  fileKey: string;
  author: string;
  message: string;
  resolved: boolean;
  nodeId?: string;
  replies: CommentReply[];
};
/** A comment thread as the host lists it (see PROTOCOL.md, comments.list). */
export type CommentThread = {
  id: string;
  parentId: string | null;
  author: { handle?: string; id?: string };
  message: string;
  createdAt?: string;
  resolvedAt: string | null;
  nodeId: string | null;
  replies: { id: string; author: { handle?: string; id?: string }; message: string; createdAt?: string }[];
};
/** Text the user selected from a chat bubble; the host quotes it at the top of the prompt. */
/** `messageId` and `turn` (the user message this text belongs to, counted from 1) tell the agent where the excerpt came from. */
export type QuoteAttachment = { kind: "quote"; id: string; speaker: "user" | "agent"; text: string; messageId?: string; turn?: number };
/** Character offset in displayText (or text for legacy messages), retained durably. */
export type AttachmentPlacement = { inlineOffset?: number };
export type Attachment = (NodeAttachment | ImageAttachment | FileAttachment | CommentAttachment | QuoteAttachment) & AttachmentPlacement;
export type RestoredAttachment = Attachment | ({ kind: "image"; name?: string; mime: string; data?: string; path?: string; artifactId?: string; width?: number; height?: number; nodeIds?: string[] } & AttachmentPlacement);

/** Which Figma file the chat is working in; the host puts it at the start of every turn. */
export type FileContext = {
  fileName: string;
  /** real Figma file key (figma.com/design/<key>/...), when known */
  fileKey?: string;
  /** Figlink's own id for the file (fl_...); not a Figma key */
  figlinkFileId?: string;
  editorType?: "figma" | "figjam";
  page?: string;
  pageId?: string;
  selectionCount?: number;
};

export type QuestionOption = { label: string; description?: string };
export type Question = {
  question: string;
  header?: string;
  options: QuestionOption[];
  multiSelect?: boolean;
};

export type AssistantMessageMetadata = { timestamp?: string; anchorId?: string; completed?: boolean };

export type AgentScope = { agentId?: string; parentAgentId?: string };
export type SubagentInfo = { agentId: string; parentAgentId?: string; name?: string; task?: string; status: "running" | "completed" | "failed" | "unknown"; report?: string };
export type ChatEvent = (
  | { type: "init"; sessionId: string; model?: string }
  | ({ type: "text"; id: string; text: string } & AssistantMessageMetadata)
  | { type: "thinking"; text: string }
  | { type: "tool_use"; toolUseId: string; name: string; input: unknown }
  | { type: "tool_result"; toolUseId: string; isError: boolean; content: string }
  | { type: "usage"; inputTokens: number; outputTokens: number; costUsd?: number }
  | { type: "done"; sessionId: string; isError: boolean; result?: string }
  | { type: "error"; message: string; transient?: boolean }
  | ({ type: "subagent" } & SubagentInfo)
) & AgentScope;

/** One past conversation entry replayed by chat.history (chronological, at most the last 200). */
export type HistoryItem = (
  | { kind: "user"; text: string; displayText?: string; id?: string; messageId?: string; attachments?: RestoredAttachment[]; context?: FileContext }
  | ({ kind: "assistant"; text: string; id?: string } & AssistantMessageMetadata)
  | { kind: "tool"; name: string; input?: unknown; result?: string; isError?: boolean; id?: string; toolUseId?: string; status?: "running" | "ok" | "error" | "unknown" }
  | ({ kind: "subagent"; id?: string } & SubagentInfo)
) & AgentScope;

/** One message waiting behind the current turn (chat.queue is authoritative). */
export type QueueItem = { messageId: string; text: string; displayText?: string; attachments?: number; attachmentDetails?: RestoredAttachment[]; context?: FileContext };

export type AgentInfo = { installed: boolean; version?: string };
export type AgentsInfo = { claude: AgentInfo; codex: AgentInfo; antigravity?: AgentInfo };

// Client to host

export type ClientMessage =
  | { type: "hello"; token: string; client: "plugin"; version: string; reqId?: string }
  | { type: "folders.list"; reqId?: string }
  | { type: "folder.check"; path: string; reqId?: string }
  | { type: "models.list"; agent: AgentId; reqId?: string }
  | {
      type: "chat.start";
      chatId: string;
      folder: string;
      agent: AgentId;
      sessionId: string | null;
      mode?: ChatMode;
      conversationId?: string;
      model: string;
      effort?: string;
      permissionMode: PermissionMode;
      transport: Transport;
      reqId?: string;
    }
  | { type: "chat.fork"; chatId: string; conversationId: string; anchorId: string; operationId: string; reqId?: string }
  | { type: "chat.recover"; chatId: string; action: "discard_pending" | "resume_queued"; reqId?: string }
  | { type: "chat.detach"; chatId: string; reqId?: string }
  | { type: "chat.attach"; chatId: string; conversationId: string; reqId?: string }
  | { type: "chat.attachment_preview"; chatId: string; artifactId: string; reqId?: string }
  | { type: "conversation.list"; folder: string; reqId?: string }
  | { type: "chat.switch"; chatId: string; operationId: string; expectedRevision: number; agent: AgentId; model: string; reqId?: string }
  | { type: "chat.cancel_switch"; chatId: string; operationId: string; targetOperationId?: string; reqId?: string }
  | { type: "chat.history"; agent: AgentId; folder: string; sessionId: string; reqId?: string }
  | {
      type: "chat.send";
      chatId: string;
      text: string;
      /** Exact composer whitespace for display; never used as the execution prompt. */
      displayText?: string;
      attachments: Attachment[];
      context?: FileContext;
      /** client-generated id (max 64 chars); the host echoes it in chat.queue and chat.user_message */
      messageId?: string;
      /** interrupt the current turn and send this message next */
      steer?: boolean;
      reqId?: string;
    }
  | { type: "chat.steer"; chatId: string; messageId: string; reqId?: string }
  | { type: "chat.cancel_queued"; chatId: string; messageId: string; reqId?: string }
  | { type: "chat.edit_queued"; chatId: string; messageId: string; text: string; expectedText: string; reqId?: string }
  | {
      type: "chat.configure";
      chatId: string;
      model?: string;
      effort?: string;
      permissionMode?: PermissionMode;
      transport?: Transport;
      reqId?: string;
    }
  | { type: "chat.abort"; chatId: string; reqId?: string }
  | { type: "chat.close"; chatId: string; reqId?: string }
  | { type: "permission.respond"; requestId: string; allow: boolean; message?: string; reqId?: string }
  | { type: "question.respond"; requestId: string; answers: Record<string, string>; reqId?: string }
  | { type: "figma.token.status"; reqId?: string }
  | { type: "comments.list"; fileKey: string; reqId?: string }
  | { type: "comments.reply"; fileKey: string; parentId: string; message: string; reqId?: string }
  | { type: "file.pick"; folder?: string; reqId?: string }
  | { type: "file.upload"; name: string; mime: string; data: string; reqId?: string };

export type ContextTransferReport = {
  through: number;
  compacted: boolean;
  source: string;
  confidence: "reported" | "estimated" | "unknown";
  counting: string;
  countConfidence: "reported" | "estimated" | "unknown";
  contextWindowTokens: number;
  availableInputTokens: number;
  inputTokens: number;
  requestBytes: number;
  requestMaxBytes: number;
  imageTokensUnknown: boolean;
  checkpoint: { kind: "extractive"; through: number; sourceSha256: string; includedUserSequences: number[]; omittedUserCount: number; includedRecentSequences: number[]; bytes: number } | null;
};

export type ConversationSnapshot = {
  type: "chat.snapshot";
  chatId: string;
  conversationId: string;
  mode: ChatMode;
  agent: AgentId;
  model: string;
  revision: number;
  sessionId: string | null;
  title: string;
  options: { model?: string; effort?: string; permissionMode?: PermissionMode; transport?: Transport };
  state: ChatRunState | "unknown";
  queue: QueueItem[];
  history: HistoryItem[];
  historyTruncated?: boolean;
  pendingSwitch: PendingSwitch | null;
  recoveryRequired?: boolean;
  recoveryMessage?: string | null;
  nativeHistoryUnavailable?: boolean;
  contextTransfer?: ContextTransferReport | null;
  permissions?: { type: "permission.request"; requestId: string; tool: string; input: unknown; description?: string; generation?: number }[];
  questions?: { type: "question.request"; requestId: string; questions: Question[]; generation?: number }[];
  reqId?: string;
};

export type ForkedConversation = { type: "chat.forked"; sourceConversationId: string; anchorId: string; operationId: string; conversationId: string; mode: "managed"; agent: AgentId; model: string; revision: number; sessionId: null; title: string; status: string; reqId?: string };

// Host to client

export type HostMessage =
  | ForkedConversation
  | { type: "hello.ok"; hostVersion: string; agents: AgentsInfo; folders: string[]; reqId?: string }
  | { type: "hello.error"; reason: string; reqId?: string }
  | { type: "folders"; folders: string[]; reqId?: string }
  | {
      type: "folder.result";
      path: string;
      ok: boolean;
      error?: string;
      sessions: { claude: Session[]; codex: Session[]; antigravity?: Session[] };
      reqId?: string;
    }
  | { type: "models"; agent: AgentId; models: Model[]; reqId?: string }
  | { type: "chat.started"; chatId: string; sessionId: string; title?: string; conversationId?: string; mode?: ChatMode; agent?: AgentId; model?: string; revision?: number; pendingSwitch?: PendingSwitch | null; reqId?: string }
  | ConversationSnapshot
  | { type: "chat.accepted"; chatId: string; messageId: string; conversationId: string; mode: ChatMode; agent: AgentId; model: string; revision: number; sessionId: string | null; title?: string; pendingSwitch?: PendingSwitch | null; queued?: boolean; reqId?: string }
  | { type: "conversation.list"; conversations: ConversationSummary[]; reqId?: string }
  | { type: "chat.switch_pending"; chatId: string; conversationId: string; operationId: string; mode: ChatMode; agent: AgentId; model: string; revision: number; pendingSwitch: PendingSwitch; reqId?: string }
  | { type: "chat.switched"; chatId: string; conversationId: string; operationId: string; mode: ChatMode; agent: AgentId; model: string; revision: number; sessionId: string | null; reqId?: string }
  | { type: "chat.switch_cancelled"; chatId: string; conversationId?: string; operationId: string; cancelledOperationId?: string; reqId?: string }
  | { type: "chat.error"; chatId: string; message: string; reqId?: string }
  | { type: "chat.history"; items: HistoryItem[]; truncated?: boolean; reqId?: string }
  | {
      type: "chat.configured";
      chatId: string;
      revision?: number;
      model: string;
      effort?: string;
      permissionMode: PermissionMode;
      transport: Transport;
      reqId?: string;
    }
  | { type: "chat.event"; chatId: string; event: ChatEvent; reqId?: string }
  | { type: "chat.state"; chatId: string; state: ChatRunState; queued: number; revision?: number; reqId?: string }
  | { type: "chat.queue"; chatId: string; items: QueueItem[]; revision?: number; reqId?: string }
  | { type: "chat.user_message"; chatId: string; messageId: string; text?: string; displayText?: string; attachments?: RestoredAttachment[]; context?: FileContext; reqId?: string }
  | { type: "chat.attachment_preview"; chatId: string; artifactId: string; mime: string; data: string; reqId?: string }
  | { type: "chat.session"; chatId: string; sessionId: string; title?: string; reqId?: string }
  | {
      type: "permission.request";
      chatId: string;
      requestId: string;
      tool: string;
      input: unknown;
      description?: string;
      reqId?: string;
    }
  | { type: "question.request"; chatId: string; requestId: string; questions: Question[]; reqId?: string }
  | { type: "file.picked"; paths: string[]; cancelled?: boolean; error?: string; reqId?: string }
  | { type: "file.uploaded"; path: string; name: string; size: number; reqId?: string }
  | { type: "figma.token"; present: boolean; reqId?: string }
  | { type: "comments.listed"; comments: CommentThread[]; reqId?: string }
  | { type: "comments.replied"; comment: unknown; reqId?: string }
  | { type: "error"; reqId?: string; message: string; code?: string };

// Plugin messages (ui <-> code.js)

export type SelectionNode = {
  id: string;
  name: string;
  type: string;
  width?: number;
  height?: number;
  parent?: string;
};

export type PluginToUi =
  | { type: "chat/selection"; editorType?: string; nodes: SelectionNode[] }
  | {
      type: "chat/selection-image";
      requestId?: string;
      mime?: "image/png";
      data?: string;
      width?: number;
      height?: number;
      nodeIds?: string[];
      images?: { mime: "image/png"; data: string; width?: number; height?: number; nodeIds: string[]; name?: string }[];
      errors?: { nodeId: string; name?: string; error: string }[];
      error?: string;
    }
  | { type: "chat/storage-value"; key: string; value?: unknown }
  | { type: "chat/size"; width: number; height: number }
  | { type: "chat/file-key"; fileKey: string }
  | {
      type: "chat/file-info";
      fileName: string;
      figlinkFileId: string;
      fileKey?: string;
      editorType?: "figma" | "figjam";
      page?: string;
      pageId?: string;
    }
  | { type: "chat/select-node-result"; requestId?: string; nodeId?: string; ok: boolean; error?: string }
  | { type: "chat/open-node-url-result"; requestId: string; ok: boolean; error?: string }
  | { type: "chat/deselect-node-result"; nodeId: string | null; ok: boolean; error?: string };

export type UiToPlugin =
  | { type: "chat/ready" }
  | { type: "chat/export-selection"; maxDim?: number; requestId?: string; nodeIds?: string[] }
  | { type: "chat/storage-get"; key: string }
  | { type: "chat/storage-set"; key: string; value: unknown }
  | { type: "chat/resize"; width: number; height: number }
  | { type: "chat/select-node"; nodeId: string; requestId?: string; fileKey?: string; figlinkFileId?: string }
  | { type: "chat/open-node-url"; requestId: string; url: string }
  | { type: "chat/deselect-node"; nodeId: string };
