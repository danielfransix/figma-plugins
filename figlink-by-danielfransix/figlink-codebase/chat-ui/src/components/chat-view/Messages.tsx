import { AlertCircleIcon, BrainIcon, CheckIcon, ChevronDownIcon, FileIcon, InfoIcon, XIcon } from "@ds/ui/icons";
import { memo } from "react";
import type { ReactElement } from "react";
import { Badge } from "@ds/ui/badge";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ds/ui/collapsible";
import { Spinner } from "@ds/ui/spinner";
import { Button } from "@ds/ui/button";
import { RESUME_TASKS_PROMPT } from "@/host/store.ts";
import type { ChatMessage } from "@/host/store.ts";
import { chatActions, useStore } from "@/host/useStore.ts";
import { ImageChip } from "./ImageChip.tsx";
import { NodeChip } from "./NodeChip.tsx";
import { SubagentRow } from "./SubagentNavigation.tsx";
import { ReplyActions } from "./ReplyActions.tsx";
import { Markdown } from "./Markdown.tsx";
import { limitChips, truncateResult } from "./text.ts";
import { displayToolName, formatToolInput, summarizeToolInput } from "./toolSummary.ts";

type Msg<K extends ChatMessage["kind"]> = Extract<ChatMessage, { kind: K }>;

function UserMessage({ m, image }: { m: Msg<"user">; image?: string }): ReactElement {
  const conversationId = useStore(s => s.activeChat?.conversationId || s.activeChat?.chatId);
  const { shown, more } = limitChips(m.attachments.names, 5);
  const extras = m.extras ?? [];
  const chipClass = "me-1 inline-flex h-6 max-w-40 min-w-0 align-middle rounded-md text-xs leading-none font-normal sm:h-6 sm:text-xs";
  const inlineAttachments = extras.map((x, i) => ({
    offset: x.inlineOffset ?? m.text.length,
    content: x.kind === "image" ? (
      <ImageChip key={i} src={x.data ? `data:${x.mime};base64,${x.data}` : undefined} name={x.name} className={chipClass}
        loadSrc={x.artifactId ? async () => {
          const preview = await chatActions().loadAttachmentPreview(x.artifactId!, conversationId);
          return `data:${preview.mime};base64,${preview.data}`;
        } : undefined} />
    ) : x.kind === "node" ? (
      <NodeChip key={i} target={x} name={x.name} nodeType={x.nodeType} className={chipClass} onNavigate={target => chatActions().navigateToNode(target)} />
    ) : (
      <Badge key={i} variant="outline" size="lg" className={chipClass} title={x.kind === "file" ? x.path : x.text}>
        <FileIcon className="size-3" />
        <span className="min-w-0 truncate">{x.name}</span>
      </Badge>
    ),
  }));
  // Older transcripts and fixtures may only have the selection summary.
  // Give those chips a place in the bubble without duplicating detailed nodes.
  if (!extras.some(x => x.kind === "node")) {
    shown.forEach((name, i) => inlineAttachments.push({ offset: m.text.length, content: <Badge key={`node-${i}`} variant="outline" size="lg" className={chipClass} title={name}><span className="min-w-0 truncate">{name}</span></Badge> }));
    if (more > 0) inlineAttachments.push({ offset: m.text.length, content: <Badge key="more" variant="outline" size="lg" className={chipClass}>+{more}</Badge> });
    if (m.attachments.nodes > 0 && !m.attachments.names.length) inlineAttachments.push({ offset: m.text.length, content: <Badge key="layers" variant="outline" size="lg" className={chipClass}>{m.attachments.nodes} layers</Badge> });
  }
  if (image && !extras.some(x => x.kind === "image")) inlineAttachments.push({ offset: m.text.length, content: <ImageChip key="screenshot" src={image} name="Screenshot" className={chipClass} /> });
  return (
    <div className="flex flex-col items-end gap-x-2 gap-y-[var(--ds-vspace-2)]">
      {(m.text || inlineAttachments.length > 0) && (
        <div data-message-role="user" data-message-id={m.id} className="[--ds-markdown-code-bg:var(--ds-bg)] min-w-0 max-w-[90%] overflow-hidden [overflow-wrap:anywhere] rounded-lg rounded-br-sm bg-muted px-3 py-[var(--ds-vspace-2)] text-foreground text-sm leading-relaxed">
          <Markdown text={m.text} compact preserveWhitespace attachments={inlineAttachments} />
        </div>
      )}
    </div>
  );
}

function ToolMessage({ m, active = true }: { m: Msg<"tool">; active?: boolean }): ReactElement {
  const summary = summarizeToolInput(m.name, m.input);
  const res = m.result ? truncateResult(m.result) : null;
  const input = formatToolInput(m.input);
  const hasInput = input.trim() !== "" && input.trim() !== "{}" && input.trim() !== "null";
  return (
    <Collapsible className="min-w-0 text-xs">
      <CollapsibleTrigger className="group flex w-full min-w-0 cursor-pointer items-center gap-x-2 gap-y-[var(--ds-vspace-2)] rounded-sm py-1.5 text-start text-muted-foreground hover:text-foreground active:text-foreground">
        {m.status === "running" && active ? (
          <Spinner className="size-3.5 shrink-0" />
        ) : m.status === "running" ? (
          <span className="inline-grid size-3.5 shrink-0 place-items-center text-muted-foreground">
            <InfoIcon className="size-3" aria-label="No result recorded" />
          </span>
        ) : m.status === "ok" ? (
          <CheckIcon className="size-3.5 shrink-0 text-success" />
        ) : (
          <XIcon className="size-3.5 shrink-0 text-destructive-foreground" />
        )}
        <span className="shrink-0 font-medium text-foreground">{displayToolName(m.name)}</span>
        {m.status === "error" && <span className="shrink-0 text-destructive-foreground">Failed</span>}
        <span className="min-w-0 flex-1 truncate">{summary}</span>
        <ChevronDownIcon className="ms-auto size-3.5 shrink-0 -rotate-90 group-data-panel-open:rotate-0" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="ms-1.5 flex flex-col gap-x-2 gap-y-[var(--ds-vspace-3,12px)] border-s border-border ps-4 pt-[var(--ds-vspace-1)] pb-[var(--ds-vspace-2)]">
          {hasInput && (
            <div className="flex min-w-0 flex-col gap-y-1">
              <span className="font-medium text-muted-foreground">Input</span>
              <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-secondary px-2 py-1.5 font-mono text-[11px] leading-snug">{input}</pre>
            </div>
          )}
          {res && (
            <div className="flex min-w-0 flex-col gap-y-1">
              <span className={`font-medium ${m.status === "error" ? "text-destructive-foreground" : "text-muted-foreground"}`}>{m.status === "error" ? "Error" : "Result"}</span>
              <pre className={`m-0 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-secondary px-2 py-1.5 font-mono text-[11px] leading-snug ${m.status === "error" ? "text-destructive-foreground" : ""}`}>
                {res.text}
                {res.truncated ? "\n… (truncated)" : ""}
              </pre>
            </div>
          )}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** Stable first-message keys in MessageList keep an explicit expansion unchanged
 * while more tool calls or results arrive. New groups start collapsed by default. */
export function ToolActivityGroup({ messages, working, defaultOpen = false }: {
  messages: Msg<"tool">[];
  working: boolean;
  defaultOpen?: boolean;
}): ReactElement {
  const failed = messages.filter((message) => message.status === "error").length;
  return (
    <Collapsible defaultOpen={defaultOpen} className="min-w-0">
      <CollapsibleTrigger className="group flex w-full min-w-0 cursor-pointer items-center gap-x-2 gap-y-[var(--ds-vspace-2)] rounded-sm py-1.5 text-start text-muted-foreground hover:text-foreground active:text-foreground">
        {working && <Spinner className="size-3.5 shrink-0" />}
        <span className="font-medium text-xs" role="status">{working ? "Working" : "Tool activity"}</span>
        <span className="text-xs">{messages.length} {messages.length === 1 ? "tool call" : "tool calls"}</span>
        {failed > 0 && <span className="text-destructive-foreground text-xs">{failed} failed</span>}
        <ChevronDownIcon className="ms-auto size-3.5 shrink-0 -rotate-90 group-data-panel-open:rotate-0" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="ms-1.5 flex min-w-0 flex-col gap-y-[var(--ds-vspace-1)] border-s border-border ps-3">
          {messages.map((message) => <ToolMessage key={message.id} m={message} active={working} />)}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function ThinkingMessage({ m }: { m: Msg<"thinking"> }): ReactElement {
  return (
    <Collapsible className="text-muted-foreground text-xs">
      <CollapsibleTrigger className="group flex w-full min-w-0 cursor-pointer items-center gap-x-2 gap-y-[var(--ds-vspace-2)] rounded-sm py-1.5 text-start text-muted-foreground hover:text-foreground active:text-foreground">
        <BrainIcon className="size-3.5 shrink-0" />
        <span className="font-medium">Thinking</span>
        <ChevronDownIcon className="ms-auto size-3.5 shrink-0 -rotate-90 group-data-panel-open:rotate-0" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="ms-1.5 mt-[var(--ds-vspace-1)] min-w-0 border-s border-border ps-4 leading-relaxed [overflow-wrap:anywhere]"><Markdown text={m.text} /></div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function Banner({ kind, text, action }: { kind: "notice" | "error"; text: string; action?: ReactElement | null }): ReactElement {
  const error = kind === "error";
  return (
    <div
      role={error ? "alert" : "status"}
      className={`flex items-start gap-x-2 gap-y-[var(--ds-vspace-2)] rounded-lg px-3 py-[calc(10px*var(--ds-vertical-space-scale,1.25))] text-xs leading-relaxed ${error ? "bg-destructive/8 text-destructive-foreground dark:bg-destructive/16" : "bg-info/8 text-info-foreground dark:bg-info/16"}`}
    >
      {error ? <AlertCircleIcon className="mt-px size-3.5 shrink-0" /> : <InfoIcon className="mt-px size-3 shrink-0" />}
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{text}</span>
      {action}
    </div>
  );
}

/** Offered only on the newest reconnect notice, while the chat is idle. Sending
 * adds a message after the notice, which removes the button again. */
function ResumeTasksButton({ id }: { id: string }): ReactElement | null {
  const offer = useStore(s => {
    const chat = s.activeChat;
    return !!chat && s.connection === "connected" && chat.state !== "busy" && !chat.starting && !chat.preparing && !chat.resumeError && !chat.recoveryRequired
      && chat.messages[chat.messages.length - 1]?.id === id;
  });
  if (!offer) return null;
  return (
    <Button type="button" size="sm" variant="ghost" className="-my-1 -me-1.5 h-6 shrink-0 px-2 text-xs" title="Ask the agent to finish unfinished or interrupted tasks"
      onClick={() => void chatActions().send(RESUME_TASKS_PROMPT)}>
      Resume tasks
    </Button>
  );
}

export const MessageItem = memo(function MessageItem({
  message,
  image,
  onFork,
  forkingMessageId,
  forkDisabledReason,
}: {
  message: ChatMessage;
  image?: string;
  onFork?: (messageId: string) => void;
  forkingMessageId?: string;
  forkDisabledReason?: string;
}): ReactElement {
  switch (message.kind) {
    case "subagent": return <SubagentRow agent={message} />;
    case "user":
      return <UserMessage m={message} image={image} />;
    case "assistant":
      return (
        <div data-reply-message="" className="group/reply min-w-0">
          <div data-message-role="assistant" data-message-id={message.id} className="min-w-0 [overflow-wrap:anywhere]"><Markdown text={message.text} /></div>
          <ReplyActions
            timestamp={message.timestamp}
            text={message.text}
            onFork={onFork ? () => onFork(message.id) : undefined}
            forking={forkingMessageId === message.id}
            forkDisabledReason={forkDisabledReason || (forkingMessageId ? "Another fork is opening" : message.agentId ? "Fork from a reply in the main conversation" : message.completed !== true || !message.anchorId ? "This reply has no saved fork point yet" : undefined)}
          />
        </div>
      );
    case "thinking":
      return <ThinkingMessage m={message} />;
    case "tool":
      return <ToolMessage m={message} />;
    case "notice":
      return <Banner kind="notice" text={message.text} action={message.action === "resume" ? <ResumeTasksButton id={message.id} /> : null} />;
    case "error":
      return <Banner kind="error" text={message.text} />;
  }
});
