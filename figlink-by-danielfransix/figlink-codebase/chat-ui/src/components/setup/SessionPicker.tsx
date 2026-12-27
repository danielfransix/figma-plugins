import { useEffect, useMemo, useRef, useState } from "react";
import { Combobox, ComboboxEmpty, ComboboxGroup, ComboboxGroupLabel, ComboboxInput, ComboboxInputGroup, ComboboxItem, ComboboxList, ComboboxPopup, ComboboxSeparator, ComboboxTrigger } from "@ds/ui/combobox";
import { CheckIcon } from "@ds/ui/icons";
import { ChatActivityMark } from "@/components/chat-view/ChatSwitcher.tsx";
import { useStore } from "@/host/useStore.ts";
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
const AGENT_NAMES: Record<AgentId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
};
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
  const activity = useStore((s) => s.chatActivity);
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
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [inputValue, setInputValue] = useState(selectedTitle);
  const [query, setQuery] = useState("");
  useEffect(() => { if (!open) setInputValue(selectedTitle); }, [selectedTitle, open]);
  const keys = useMemo(() => items.map(item => item.value), [items]);
  const labels = useMemo(() => new Map(items.map(item => [item.value, item.label])), [items]);
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => terms.every(term => text.toLocaleLowerCase().includes(term));
  const filteredOptions = options.filter(option => matches([option.label, AGENT_NAMES[option.picked.agent], option.picked.model, option.picked.id].filter(Boolean).join(" ")));
  const showNew = matches("New session");
  const managed = filteredOptions.filter((option) => option.picked.mode === "managed");
  const native = filteredOptions.filter((option) => option.picked.mode !== "managed");
  const filteredKeys = [...(showNew ? [NEW_SESSION] : []), ...managed.map(option => option.value), ...native.map(option => option.value)];

  const row = (option: PickerOption) => {
    const time = formatRelativeDate(option.updatedAt);
    const metadata = [AGENT_NAMES[option.picked.agent], option.picked.model, time].filter(Boolean).join(" · ");
    const selected = option.value === selectedKey;
    return (
      <ComboboxItem key={option.value} value={option.value} selected={selected} className="py-2">
        <span className="flex min-w-0 items-center gap-x-2">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="truncate font-medium" title={option.label}>{option.label}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs font-normal" title={metadata}>
              <span aria-hidden="true"><AgentIcon agent={option.picked.agent} className="size-3 shrink-0" /></span>
              <span className="truncate">{metadata}</span>
            </span>
          </span>
          {(() => {
            const a = option.picked.conversationId ? activity[option.picked.conversationId] : undefined;
            return a?.running || a?.waiting
              ? <span className="flex size-4 shrink-0 items-center justify-center"><ChatActivityMark running={a.running} waiting={a.waiting} /></span>
              : <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">{selected ? <CheckIcon className="size-4" /> : null}</span>;
          })()}
        </span>
      </ComboboxItem>
    );
  };

  return (
    <Combobox
      multiple={false}
      disabled={disabled}
      items={keys}
      filteredItems={filteredKeys}
      itemToStringLabel={(key) => labels.get(key) || selectedTitle}
      value={selectedKey}
      open={open}
      onOpenChange={(next) => { setOpen(next); if (!next) setQuery(""); }}
      inputValue={inputValue}
      onInputValueChange={(next, details) => {
        setInputValue(next);
        if (details.reason === "input-change" || details.reason === "input-clear") setQuery(next);
      }}
      autoHighlight
      onValueChange={(next) => {
        if (next === NEW_SESSION) { onPick(null); return; }
        const option = options.find((item) => item.value === next);
        if (option) onPick(option.picked);
      }}
    >
      <ComboboxInputGroup ref={anchor}>
      <ComboboxInput
        id={id}
        size="sm"
        title={selectedTitle}
        aria-label={aria["aria-label"] ?? (aria["aria-labelledby"] ? undefined : "Session")}
        aria-labelledby={aria["aria-labelledby"]}
        aria-describedby={aria["aria-describedby"]}
        placeholder="Search sessions…"
        onFocus={(event) => event.currentTarget.select()}
        onClick={(event) => { if (!query) event.currentTarget.select(); }}
      />
      <ComboboxTrigger aria-label="Show sessions" />
      </ComboboxInputGroup>
      <ComboboxPopup anchor={anchor} style={{ maxWidth: "calc(100vw - 2rem)" }}>
      <ComboboxList>
        {showNew && <ComboboxItem value={NEW_SESSION} selected={selectedKey === NEW_SESSION}>
          <span className="flex items-center gap-x-2">
            <span className="min-w-0 flex-1 truncate">New session</span>
            <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">{selectedKey === NEW_SESSION ? <CheckIcon className="size-4" /> : null}</span>
          </span>
        </ComboboxItem>}
        {managed.length > 0 && <ComboboxGroup><ComboboxGroupLabel>FigLink sessions</ComboboxGroupLabel>{managed.map(row)}</ComboboxGroup>}
        {managed.length > 0 && native.length > 0 && <ComboboxSeparator />}
        {native.length > 0 && <ComboboxGroup><ComboboxGroupLabel>Native sessions</ComboboxGroupLabel>{native.map(row)}</ComboboxGroup>}
      </ComboboxList>
      <ComboboxEmpty>No matching sessions</ComboboxEmpty>
      </ComboboxPopup>
    </Combobox>
  );
}
