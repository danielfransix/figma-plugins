import { useState } from "react";
import { Header } from "../components/chat-view/Header.tsx";
import { MessageList } from "../components/chat-view/MessageList.tsx";
import { ChatComposer } from "../components/chat-view/ChatComposer.tsx";
import type { ActiveChat, ChatMessage } from "../host/store.ts";

export type ConversationPreviewState = "populated" | "empty" | "busy" | "error";

const examples: ChatMessage[] = [
  { id: "user-1", kind: "user", text: "Make these settings feel native to Figma.", attachments: { nodes: 2, names: ["Settings panel", "Connection status"], image: false } },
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
        selectionCount={2} selectionAttached={false} shortcutLabel="Ctrl+Shift+L"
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
