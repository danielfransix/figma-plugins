import { AlertCircleIcon, BrainIcon, CheckIcon, ChevronDownIcon, FileIcon, InfoIcon, XIcon } from "@ds/ui/icons";
import { memo } from "react";
import type { ReactElement } from "react";
import { Badge } from "@ds/ui/badge";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ds/ui/collapsible";
import { Spinner } from "@ds/ui/spinner";
import type { ChatMessage } from "@/host/store.ts";
import { Markdown } from "./Markdown.tsx";
import { limitChips, truncateResult } from "./text.ts";
import { displayToolName, formatToolInput, summarizeToolInput } from "./toolSummary.ts";

type Msg<K extends ChatMessage["kind"]> = Extract<ChatMessage, { kind: K }>;

function UserMessage({ m, image }: { m: Msg<"user">; image?: string }): ReactElement {
  const { shown, more } = limitChips(m.attachments.names, 5);
  const extras = m.extras ?? [];
  return (
    <div className="flex flex-col items-end gap-x-2 gap-y-[var(--ds-vspace-2)]">
      {extras.length > 0 && (
        <div className="flex max-w-[90%] flex-wrap items-center justify-end gap-x-2 gap-y-[var(--ds-vspace-2)]">
          {extras.map((x, i) =>
            x.kind === "image" ? (
              <img
                key={i}
                src={`data:${x.mime};base64,${x.data}`}
                alt={x.name}
                title={x.name}
                className="h-16 w-auto max-w-32 rounded-lg object-cover"
              />
            ) : (
              <Badge key={i} variant="secondary" size="lg" className="max-w-48" title={x.kind === "file" ? x.path : x.text}>
                <FileIcon />
                <span className="truncate">{x.name}</span>
              </Badge>
            ),
          )}
        </div>
      )}
      {m.text && (
        <div data-message-role="user" className="[--ds-markdown-code-bg:var(--ds-bg)] min-w-0 max-w-[90%] overflow-hidden [overflow-wrap:anywhere] rounded-lg rounded-br-sm bg-muted px-3 py-[var(--ds-vspace-2)] text-foreground text-sm leading-relaxed">
          <Markdown text={m.text} />
        </div>
      )}
      {(m.attachments.nodes > 0 || m.attachments.image) && (
        <div className="flex max-w-[90%] flex-wrap items-center justify-end gap-x-2 gap-y-[var(--ds-vspace-2)]">
          {image && (
            <img src={image} alt="Selection screenshot" className="h-12 w-auto max-w-28 rounded-lg object-cover" />
          )}
          {shown.map((n, i) => (
            <Badge key={i} variant="secondary" size="lg" className="max-w-36">
              <span className="truncate">{n}</span>
            </Badge>
          ))}
          {more > 0 && (
            <Badge variant="secondary" size="lg">
              +{more}
            </Badge>
          )}
          {m.attachments.nodes > m.attachments.names.length && m.attachments.names.length === 0 && (
            <Badge variant="secondary" size="lg">
              {m.attachments.nodes} layers
            </Badge>
          )}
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

function Banner({ kind, text }: { kind: "notice" | "error"; text: string }): ReactElement {
  const error = kind === "error";
  return (
    <div
      role={error ? "alert" : "status"}
      className={`flex items-start gap-x-2 gap-y-[var(--ds-vspace-2)] rounded-lg px-3 py-[calc(10px*var(--ds-vertical-space-scale,1.25))] text-xs leading-relaxed ${error ? "bg-destructive/8 text-destructive-foreground dark:bg-destructive/16" : "bg-info/8 text-info-foreground dark:bg-info/16"}`}
    >
      {error ? <AlertCircleIcon className="mt-px size-3.5 shrink-0" /> : <InfoIcon className="mt-px size-3 shrink-0" />}
      <span className="min-w-0 whitespace-pre-wrap break-words">{text}</span>
    </div>
  );
}

export const MessageItem = memo(function MessageItem({
  message,
  image,
}: {
  message: ChatMessage;
  image?: string;
}): ReactElement {
  switch (message.kind) {
    case "user":
      return <UserMessage m={message} image={image} />;
    case "assistant":
      return <div data-message-role="assistant" className="min-w-0 [overflow-wrap:anywhere]"><Markdown text={message.text} /></div>;
    case "thinking":
      return <ThinkingMessage m={message} />;
    case "tool":
      return <ToolMessage m={message} />;
    case "notice":
      return <Banner kind="notice" text={message.text} />;
    case "error":
      return <Banner kind="error" text={message.text} />;
  }
});
