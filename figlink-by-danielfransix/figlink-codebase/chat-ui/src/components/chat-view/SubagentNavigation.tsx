import type { ChatMessage } from "@/host/store.ts";
import type { SubagentInfo } from "@/host/protocol.ts";
import { ArrowLeftIcon, ChevronRightIcon, BrainIcon } from "@ds/ui/icons";
import { Spinner } from "@ds/ui/spinner";
import { agentPath } from "@/host/subagent-navigation.ts";

export { agentMessages, agentPath } from "@/host/subagent-navigation.ts";

export function SubagentRow({ agent, onOpen }: {
  agent: SubagentInfo;
  onOpen?: (id: string) => void;
}) {
  const name = agent.name?.trim() || "Subagent";
  const task = agent.task?.trim();
  const status = agent.status === "running" ? "Working"
    : agent.status === "completed" ? "Completed"
    : agent.status === "failed" ? "Failed" : "Outcome unconfirmed";
  const description = [name, task, status, agent.report].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      data-subagent-id={agent.agentId}
      aria-label={`Open ${name} conversation (${status})${task ? `: ${task}` : ""}`}
      title={description}
      disabled={!onOpen}
      onClick={() => onOpen?.(agent.agentId)}
      className="flex w-full min-w-0 items-center gap-2 rounded-md py-2 text-left text-xs text-muted-foreground hover:text-foreground"
    >
      {agent.status === "running"
        ? <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
        : <BrainIcon aria-hidden="true" className="size-3.5 shrink-0" />}
      <span className="flex min-w-0 flex-1 items-baseline gap-2 overflow-hidden whitespace-nowrap">
        <span className="min-w-0 truncate font-medium text-foreground">{name}</span>
        {task ? <span className="min-w-0 flex-1 truncate">{task}</span> : null}
      </span>
      <span className="shrink-0 whitespace-nowrap text-[10px]">{status}</span>
      <ChevronRightIcon aria-hidden="true" className="size-3 shrink-0" />
    </button>
  );
}

export function SubagentBreadcrumb({ messages, agentId, onNavigate }: {
  messages: ChatMessage[];
  agentId: string;
  onNavigate: (id?: string) => void;
}) {
  const path = agentPath(messages, agentId);
  const parentId = path.length > 1 ? path[path.length - 2].agentId : undefined;
  return (
    <nav aria-label="Subagent breadcrumb" className="flex min-w-0 shrink-0 items-center gap-1 border-b border-border px-4 py-3 text-xs">
      <button
        type="button"
        onClick={() => onNavigate(parentId)}
        aria-label="Back to parent agent"
        className="shrink-0 p-1 text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" />
      </button>
      <button type="button" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={() => onNavigate()}>
        Main chat
      </button>
      {path.map((agent, index) => (
        <span className="flex min-w-0 items-center gap-1" key={agent.agentId}>
          <ChevronRightIcon className="size-3 shrink-0" />
          <button
            type="button"
            className="min-w-0 truncate"
            title={agent.name || "Subagent"}
            aria-current={index === path.length - 1 ? "page" : undefined}
            onClick={() => onNavigate(agent.agentId)}
          >
            {agent.name || "Subagent"}
          </button>
        </span>
      ))}
    </nav>
  );
}
