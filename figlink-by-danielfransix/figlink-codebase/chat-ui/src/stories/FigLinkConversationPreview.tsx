import { useState } from "react";
import { Header } from "../components/chat-view/Header.tsx";
import { MessageList } from "../components/chat-view/MessageList.tsx";
import { ChatComposer } from "../components/chat-view/ChatComposer.tsx";
import type { ActiveChat, ChatMessage } from "../host/store.ts";

export type ConversationPreviewState = "populated" | "empty" | "busy" | "error";

const examples: ChatMessage[] = [
  { id: "user-1", kind: "user", text: "Make these settings feel native to Figma.", attachments: { nodes: 2, names: ["Settings panel", "Connection status"], image: false } },
  {
    id: "user-inline", kind: "user", text: "Use this reference for the settings panel.",
    attachments: { nodes: 1, names: ["Settings panel"], image: true },
    extras: [
      { kind: "image", name: "Reference image", mime: "image/svg+xml", data: btoa('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300"><rect width="480" height="300" fill="#dce7ec"/><rect x="32" y="32" width="416" height="236" rx="16" fill="#fff"/><rect x="56" y="56" width="160" height="20" rx="5" fill="#40545f"/><rect x="56" y="104" width="368" height="48" rx="8" fill="#edf2f5"/><rect x="56" y="172" width="224" height="72" rx="8" fill="#edf2f5"/></svg>'), inlineOffset: 19 },
      { kind: "node", name: "Settings panel", nodeId: "preview-settings", nodeType: "FRAME", inlineOffset: 37 },
    ],
  },
  { id: "assistant-1", kind: "assistant", text: "I’ll use the shared theme tokens, compact controls, and clear section dividers.\n\n- Keep the current setup flow.\n- Check light and dark themes.\n- Preserve keyboard access." },
  { id: "tool-1", kind: "tool", toolUseId: "tool-use-1", name: "figma.get_selection", input: {}, status: "ok", result: "2 selected frames" },
];

/** Production components with local example data. Does not mount App, start a host,
 * read Figma selection, or send plugin messages. Keep it outside the shipped entry. */
export function FigLinkConversationPreview({
  state = "populated",
  longContent = false,
}: {
  state?: ConversationPreviewState;
  longContent?: boolean;
}) {
  const [sent, setSent] = useState<ChatMessage[]>([]);
  const [stopped, setStopped] = useState(false);
  const busy = state === "busy" && !stopped;
  const initial = state === "empty" ? [] : examples;
  const messages: ChatMessage[] = state === "error"
    ? [...initial, { id: "error-1", kind: "error", text: "Connection lost. Start the local agent host, then reconnect to continue." }, ...sent]
    : [...initial, ...sent];
  const chat: ActiveChat = {
    chatId: "storybook-preview", sessionId: null,
    title: longContent ? "Review the shared settings components for every plugin in this repository" : "Native plugin settings",
    starting: false, preparing: false, state: busy ? "busy" : "idle", queued: 0, queue: [],
    messages, usage: { inputTokens: 1200, outputTokens: 340, costUsd: 0 },
  };
  return (
    <div id="figlink-chat-root" className="flex h-full min-h-0 flex-col">
      <Header chat={chat} folder="C:/projects/figma-plugins" onNewChat={() => setSent([])} />
      <MessageList messages={messages} busy={busy} />
      <ChatComposer
        selectionCount={2}
        hasMessages={messages.length > 0} busy={busy} queue={[]} onSteerQueued={() => undefined} onCancelQueued={() => undefined} onEditQueued={async () => true} drafts={[]} attachError={null}
        onAttachSelection={() => undefined} onPickFiles={() => undefined}
        onAttachFile={() => undefined} onRemoveAttachment={() => undefined}
        onAbort={() => setStopped(true)}
        onSend={(text) => setSent((previous) => [...previous, {
          id: `preview-${previous.length}`, kind: "user", text,
          attachments: { nodes: 0, names: [], image: false },
        }])}
      />
    </div>
  );
}
