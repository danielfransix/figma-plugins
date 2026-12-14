import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { ClockIcon, SearchIcon } from "@ds/ui/icons";
import { Button } from "@ds/ui/button";
import { Input } from "@ds/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "@ds/ui/popover";
import { Spinner } from "@ds/ui/spinner";
import { cn } from "@ds/lib/utils";
import type { ConversationSummary } from "@/host/protocol.ts";
import { chatActions, useStore } from "@/host/useStore.ts";

/** Compact age such as "now", "7m", "8h", "1d". */
export function shortAge(ms: number, now: number = Date.now()): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const min = Math.floor(Math.max(0, now - ms) / 60000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

/** Right-hand status for a chat: a spinner while its turn runs, a dot while it waits for the user. */
export function ChatActivityMark({ running, waiting }: { running?: boolean; waiting?: boolean }): ReactElement | null {
  if (running) return <Spinner className="size-3.5 shrink-0" aria-label="Running" />;
  if (waiting) return <span role="img" aria-label="Waiting for you" title="Waiting for you" className="size-2 shrink-0 rounded-full bg-[var(--ds-warning)]" />;
  return null;
}

/** Clock button plus searchable dropdown of this folder's chats. Picking one switches the visible chat; the others keep running. */
export function ChatSwitcher({ activeConversationId, disabled }: { activeConversationId?: string; disabled?: boolean }): ReactElement {
  const actions = chatActions();
  const conversations = useStore((s) => s.conversations);
  const activity = useStore((s) => s.chatActivity);
  const folder = useStore((s) => s.settings.folder);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open && folder) void actions.listConversations(folder);
    if (!open) setQuery("");
  }, [open, folder]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...conversations]
      .filter((c) => !q || (c.title || "Untitled chat").toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [conversations, query]);

  const pick = (c: ConversationSummary) => {
    setOpen(false);
    if (c.conversationId === activeConversationId) return;
    void actions.startChat({ conversationId: c.conversationId, mode: c.mode, agent: c.agent, model: c.model, title: c.title });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button type="button" size="icon-sm" variant="ghost" aria-label="Switch chat" title="Switch chat" disabled={disabled} />}>
        <ClockIcon />
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" inset="compact" className="w-[22rem] max-w-[calc(100vw-1rem)]">
        <div className="flex w-full min-w-0 flex-col gap-y-[var(--ds-vspace-2)]">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute start-2.5 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search chats…" aria-label="Search chats" className="ps-5" />
          </div>
          {rows.length === 0 ? (
            <p className="m-0 text-muted-foreground text-xs">{query ? "No matching chats." : "No chats yet."}</p>
          ) : (
            <ul aria-label="Chats" className="m-0 max-h-[clamp(0px,calc(var(--available-height)-88px),18rem)] list-none overflow-y-auto p-0">
              {rows.map((c) => {
                const a = activity[c.conversationId];
                const current = c.conversationId === activeConversationId;
                return (
                  <li key={c.conversationId}>
                    <button
                      type="button"
                      aria-current={current || undefined}
                      onClick={() => pick(c)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-x-2 rounded-md px-2 py-2 text-start text-sm text-[var(--ds-overlay-text)] outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ds-focus)]",
                        current ? "bg-[var(--ds-overlay-selected)] font-semibold" : "hover:bg-[var(--ds-overlay-hover)]",
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate" title={c.title || "Untitled chat"}>{c.title || "Untitled chat"}</span>
                      <span className="shrink-0 text-muted-foreground text-xs tabular-nums">{shortAge(c.updatedAt)}</span>
                      <span className="flex size-4 shrink-0 items-center justify-center"><ChatActivityMark running={a?.running} waiting={a?.waiting} /></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
