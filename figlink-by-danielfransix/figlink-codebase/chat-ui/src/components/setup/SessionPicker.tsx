import { useMemo } from "react";
import { Select, SelectGroup, SelectGroupLabel, SelectItem, SelectPopup, SelectSeparator, SelectTrigger, SelectValue } from "@ds/ui/select";
import { CheckIcon } from "@ds/ui/icons";
import { AgentIcon } from "@/components/chat-view/AgentIcon.tsx";
import type { AgentId, ChatMode, ConversationSummary, Session } from "@/host/protocol.ts";
import { formatRelativeDate } from "./helpers.ts";

export type TaggedSession = Session & { agent: AgentId };
export type PickedSession = {
  id: string;
  agent: AgentId;
  title: string;
  /** Indexed FigLink identity; never send this as a native session ID. */
  conversationId?: string;
  mode?: ChatMode;
  model?: string;
} | null;

export type SessionPickerProps = {
  sessions: readonly TaggedSession[];
  conversations?: readonly ConversationSummary[];
  value: PickedSession;
  onPick: (session: PickedSession) => void;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
};

const NEW_SESSION = "new-session";
const NO_CONVERSATIONS: readonly ConversationSummary[] = [];
const AGENT_NAMES: Record<AgentId, string> = { claude: "Claude Code", codex: "Codex" };
const sessionKey = (session: NonNullable<PickedSession>) => session.conversationId
  ? JSON.stringify(["conversation", session.conversationId])
  : JSON.stringify(["native", session.agent, session.id]);

type PickerOption = {
  value: string;
  label: string;
  updatedAt: number;
  picked: NonNullable<PickedSession>;
};

/** Native sessions retain provider identity. Indexed conversations retain
 * their immutable mode and restore through conversationId instead. */
export function SessionPicker({ sessions, conversations = NO_CONVERSATIONS, value, onPick, disabled, id, ...aria }: SessionPickerProps) {
  const options = useMemo(() => {
    const indexed: PickerOption[] = conversations.map((conversation) => {
      const picked: NonNullable<PickedSession> = {
        id: conversation.conversationId,
        conversationId: conversation.conversationId,
        mode: conversation.mode,
        model: conversation.model,
        agent: conversation.agent,
        title: conversation.title,
      };
      return { value: sessionKey(picked), label: conversation.title || "Untitled chat", updatedAt: conversation.updatedAt, picked };
    });
    // Only a native conversation's explicit binding proves that a CLI history
    // row is the same session. Managed bindings and title matches are not proof.
    const indexedNativeIds = new Set(conversations
      .filter((conversation) => conversation.mode === "native" && conversation.sessionId)
      .map((conversation) => JSON.stringify([conversation.agent, conversation.sessionId])));
    const native: PickerOption[] = sessions
      .filter((session) => !indexedNativeIds.has(JSON.stringify([session.agent, session.id])))
      .map((session) => {
        const picked: NonNullable<PickedSession> = { id: session.id, agent: session.agent, title: session.title, mode: "native" };
        return { value: sessionKey(picked), label: session.title || "Untitled session", updatedAt: session.updatedAt, picked };
      });
    return [...indexed, ...native].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [sessions, conversations]);
  const items = useMemo(() => [
    { value: NEW_SESSION, label: "New session" },
    ...options.map(({ value: key, label }) => ({ value: key, label })),
  ], [options]);
  const indexedSelection = value && !value.conversationId
    ? conversations.find((conversation) => conversation.mode === "native" && conversation.agent === value.agent && conversation.sessionId === value.id)
    : undefined;
  const selectedKey = indexedSelection
    ? JSON.stringify(["conversation", indexedSelection.conversationId])
    : value ? sessionKey(value) : NEW_SESSION;
  const selectedTitle = value
    ? options.find((option) => option.value === selectedKey)?.label || value.title || "Untitled session"
    : "New session";

  const row = (option: PickerOption) => {
    const time = formatRelativeDate(option.updatedAt);
    const metadata = [AGENT_NAMES[option.picked.agent], option.picked.model, time].filter(Boolean).join(" · ");
    const selected = option.value === selectedKey;
    return (
      <SelectItem key={option.value} value={option.value} selected={selected} label={option.label} className="py-2">
        <span className="flex min-w-0 items-center gap-x-2">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="truncate font-medium" title={option.label}>{option.label}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs font-normal" title={metadata}>
              <span aria-hidden="true"><AgentIcon agent={option.picked.agent} className="size-3 shrink-0" /></span>
              <span className="truncate">{metadata}</span>
            </span>
          </span>
          <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">{selected ? <CheckIcon className="size-4" /> : null}</span>
        </span>
      </SelectItem>
    );
  };
  const managed = options.filter((option) => option.picked.mode === "managed");
  const native = options.filter((option) => option.picked.mode !== "managed");

  return (
    <Select
      multiple={false}
      disabled={disabled}
      items={items}
      value={selectedKey}
      onValueChange={(next) => {
        if (next === NEW_SESSION) { onPick(null); return; }
        const option = options.find((item) => item.value === next);
        if (option) onPick(option.picked);
      }}
    >
      <SelectTrigger
        id={id}
        size="sm"
        title={selectedTitle}
        aria-label={aria["aria-label"] ?? (aria["aria-labelledby"] ? undefined : "Session")}
        aria-labelledby={aria["aria-labelledby"]}
        aria-describedby={aria["aria-describedby"]}
      >
        <SelectValue>{() => selectedTitle}</SelectValue>
      </SelectTrigger>
      <SelectPopup
        alignItemWithTrigger={false}
        style={{ width: "var(--anchor-width)", maxWidth: "calc(100vw - 2rem)" }}
        className="max-h-[max(0px,min(23rem,calc(var(--available-height)_-_1rem)))] w-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <SelectItem value={NEW_SESSION} selected={selectedKey === NEW_SESSION} label="New session">
          <span className="flex items-center gap-x-2">
            <span className="min-w-0 flex-1 truncate">New session</span>
            <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">{selectedKey === NEW_SESSION ? <CheckIcon className="size-4" /> : null}</span>
          </span>
        </SelectItem>
        {managed.length > 0 && <SelectGroup><SelectGroupLabel>FigLink sessions</SelectGroupLabel>{managed.map(row)}</SelectGroup>}
        {managed.length > 0 && native.length > 0 && <SelectSeparator />}
        {native.length > 0 && <SelectGroup><SelectGroupLabel>Native sessions</SelectGroupLabel>{native.map(row)}</SelectGroup>}
      </SelectPopup>
    </Select>
  );
}
