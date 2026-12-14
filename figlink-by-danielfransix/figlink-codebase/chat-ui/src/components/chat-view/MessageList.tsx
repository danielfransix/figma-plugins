import { MessageSquareIcon } from "@ds/ui/icons";
import type { ReactElement } from "react";
import { useMemo } from "react";
import { ChatConversation } from "@/components/chat/chat-conversation";
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll";
import { ChatEmptyState } from "@/components/chat/chat-states";
import { Spinner } from "@ds/ui/spinner";
import type { ChatMessage } from "@/host/store.ts";
import { SubagentRow } from "./SubagentNavigation.tsx";
import { MessageItem, ToolActivityGroup } from "./Messages.tsx";

type MessageRow =
  | { kind: "message"; id: string; message: ChatMessage }
  | { kind: "tools"; id: string; messages: Extract<ChatMessage, { kind: "tool" }>[] };

export function MessageList({
  messages,
  busy,
  image,
  onOpenSubagent,
  emptyTitle,
  onFork,
  forkingMessageId,
  forkDisabledReason,
}: {
  messages: ChatMessage[];
  busy: boolean;
  image?: string;
  onOpenSubagent?: (id: string) => void;
  emptyTitle?: string;
  onFork?: (messageId: string) => void;
  forkingMessageId?: string;
  forkDisabledReason?: string;
}): ReactElement {
  const { rows, latestToolGroupId } = useMemo(() => {
    const rows: MessageRow[] = [];
    let latestToolGroupId: string | null = null;
    for (const message of messages) {
      if (message.kind === "tool") {
        const previous = rows[rows.length - 1];
        if (previous?.kind === "tools") {
          previous.messages.push(message);
          latestToolGroupId = previous.id;
        } else {
          const id = `tools:${message.id}`;
          rows.push({ kind: "tools", id, messages: [message] });
          latestToolGroupId = id;
        }
      } else {
        rows.push({ kind: "message", id: message.id, message });
        // A new user turn must not make a prior turn's tools look active again.
        if (message.kind === "user") latestToolGroupId = null;
      }
    }
    return { rows, latestToolGroupId };
  }, [messages]);
  const workingToolGroupId = busy ? latestToolGroupId : null;
  const last = messages[messages.length - 1];
  const layoutKey = `${last?.id ?? ""}:${last && "text" in last ? last.text.length : ""}:${last && last.kind === "tool" ? last.status : ""}`;
  const scroll = useChatScroll({ itemCount: rows.length, layoutKey });
  // The screenshot belongs to the most recent user message only.
  const lastUserId = [...messages].reverse().find((m) => m.kind === "user")?.id;
  return (
    <ChatConversation
      scroll={scroll}
      label="Conversation"
      jumpLabel="Latest"
      contentClassName="flex flex-col gap-0 px-[var(--ds-inset,16px)] py-[var(--ds-inset-block,16px)]"
      live="off"
    >
      {messages.length === 0 ? (
        <ChatEmptyState
          icon={<MessageSquareIcon weight="regular" />}
          title={emptyTitle || "Start a conversation"}
        />
      ) : (
        rows.map((row, index) => {
          const previous = rows[index - 1];
          const startsTurn = row.kind === "message" && row.message.kind === "user";
          const followsUser = previous?.kind === "message" && previous.message.kind === "user";
          const spacing = index === 0 ? "0px"
            : startsTurn ? "var(--ds-vgap-section,30px)"
            : followsUser ? "var(--ds-vgap-group,20px)"
            : "var(--ds-vgap-related,10px)";
          return (
            <div key={row.id} className="min-w-0" style={{ marginBlockStart: spacing }}>
              {row.kind === "tools"
                ? <ToolActivityGroup messages={row.messages} working={row.id === workingToolGroupId} />
                : row.message.kind === "subagent" ? <SubagentRow agent={row.message} onOpen={onOpenSubagent} /> : <MessageItem message={row.message} image={row.id === lastUserId ? image : undefined} onFork={onFork} forkingMessageId={forkingMessageId} forkDisabledReason={forkDisabledReason} />}
            </div>
          );
        })
      )}
      {busy && !workingToolGroupId && (
        <div className="mt-[var(--ds-vgap-related,10px)] flex items-center gap-x-2 gap-y-[var(--ds-vspace-2)] text-muted-foreground text-xs" role="status">
          <Spinner className="size-3.5" /> Working...
        </div>
      )}
    </ChatConversation>
  );
}
