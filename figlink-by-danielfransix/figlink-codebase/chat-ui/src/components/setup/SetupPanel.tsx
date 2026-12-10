import { useEffect, useId, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "@ds/ui/button";
import { Input } from "@ds/ui/input";
import { DisclosureSummary } from "@ds/ui/disclosure";
import { InfoLabel } from "@/components/InfoLabel.tsx";
import { Label } from "@ds/ui/label";
import { Spinner } from "@ds/ui/spinner";
import { CheckIcon } from "@ds/ui/icons";
import { SegmentedControl, SegmentedControlItem } from "@ds/ui/segmented-control";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@ds/ui/select";
import { chatActions, useStore } from "@/host/useStore.ts";
import type { AgentId } from "@/host/protocol.ts";
import type { FolderCheck } from "@/host/store.ts";
import { ShortcutControl } from "@/components/shortcut/ShortcutControl.tsx";
import { ConnectionPanel } from "./ConnectionPanel.tsx";
import { ExternalSelection } from "./ExternalSelection.tsx";
import { SessionPicker } from "./SessionPicker.tsx";
import type { PickedSession, TaggedSession } from "./SessionPicker.tsx";
import {
  cleanFolderInput,
  shortFolder,
} from "./helpers.ts";

type Option<T extends string> = { value: T; label: string };

const AGENT_OPTIONS: Option<AgentId>[] = [
  { value: "claude", label: "Claude Code" },
  { value: "codex", label: "Codex" },
];
const AGENT_NAMES: Record<AgentId, string> = { claude: "Claude Code", codex: "Codex" };
const PLACEMENT_OPTIONS: Option<"external" | "builtin">[] = [
  { value: "external", label: "External agent" },
  { value: "builtin", label: "Built-in chat" },
];

export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (v: T) => void;
}) {
  return (
    <SegmentedControl
      aria-label={props.label}
      className="w-full"
      role="radiogroup"
      size="sm"
      onKeyDown={(event) => {
        const direction = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
          : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
        if (!direction && event.key !== "Home" && event.key !== "End") return;
        event.preventDefault();
        const current = props.options.findIndex((option) => option.value === props.value);
        const index = event.key === "Home" ? 0 : event.key === "End" ? props.options.length - 1
          : (current + direction + props.options.length) % props.options.length;
        props.onChange(props.options[index].value);
        event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[index]?.focus();
      }}
    >
      {props.options.map((o) => {
        const on = o.value === props.value;
        return (
          <SegmentedControlItem
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            className="flex-1"
            data-checked={on ? "" : undefined}
            key={o.value}
            onClick={() => props.onChange(o.value)}
            role="radio"
          >
            {o.label}
          </SegmentedControlItem>
        );
      })}
    </SegmentedControl>
  );
}

function Field(props: { label: string; htmlFor?: string; hint?: ReactNode; children: ReactNode }) {
  const label = <Label htmlFor={props.htmlFor} className="cursor-inherit">{props.label}</Label>;
  return (
    <div className="flex flex-col gap-x-1 gap-y-[var(--ds-vspace-1)]">
      {props.hint ? <InfoLabel label={label}>{props.hint}</InfoLabel> : <div className="flex items-center">{label}</div>}
      {props.children}
    </div>
  );
}

function Pick(props: {
  value: string | null;
  items: { value: string; label: string }[];
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  label?: string;
}) {
  return (
    <Select
      disabled={props.disabled}
      items={props.items}
      onValueChange={(v) => {
        if (typeof v === "string") props.onChange(v);
      }}
      value={props.value}
    >
      <SelectTrigger id={props.id} aria-label={props.label} size="sm">
        <SelectValue placeholder={props.placeholder ?? "Select"} />
      </SelectTrigger>
      <SelectPopup>
        {props.items.map((i) => (
          <SelectItem key={i.value} value={i.value} selected={i.value === props.value}>
            <span className="flex min-w-0 items-center gap-x-2">
              <span className="min-w-0 flex-1 truncate">{i.label}</span>
              <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">{i.value === props.value ? <CheckIcon className="size-4" /> : null}</span>
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function AgentPicker({ value, onChange, options = AGENT_OPTIONS }: {
  value: AgentId;
  onChange: (value: AgentId) => void;
  options?: Option<AgentId>[];
}) {
  return <Pick label="Agent" value={value} items={options} onChange={(next) => {
    if (next === "claude" || next === "codex") onChange(next);
  }} />;
}

export function ConnectionCard({ presentation = "setup" }: { presentation?: "setup" | "status" } = {}) {
  const connection = useStore((s) => s.connection);
  const connectionError = useStore((s) => s.connectionError);
  const hostVersion = useStore((s) => s.hostVersion);
  const figmaToken = useStore((s) => s.figmaToken);
  const savedToken = useStore((s) => s.settings.token);
  const [token, setToken] = useState(savedToken);
  useEffect(() => setToken(savedToken), [savedToken]);

  const actions = chatActions();
  const connecting = connection === "connecting";

  const submit = () => {
    const t = token.trim();
    if (t && !connecting) void actions.connect(undefined, t);
  };

  return <ConnectionPanel presentation={presentation} connection={connection} error={connectionError} hostVersion={hostVersion} figmaToken={figmaToken} token={token} onTokenChange={setToken} onConnect={submit} onDisconnect={() => actions.disconnect()} />;
}

function ExternalSection() {
  const nodes = useStore((s) => s.selection.nodes);
  return <ExternalSelection nodes={nodes} onDeselect={(nodeId) => chatActions().deselectNode(nodeId)} />;
}

function FolderSection(props: {
  picked: PickedSession;
  onPick: (s: PickedSession) => void;
  verified: FolderCheck | null;
  draft: string;
  onDraftChange: (value: string) => void;
}) {
  const folder = useStore((s) => s.settings.folder);
  const folders = useStore((s) => s.folders);
  const conversations = useStore((s) => s.conversations);
  const check = useStore((s) => s.folderCheck);
  const checking = useStore((s) => s.folderChecking);
  const connected = useStore((s) => s.connection === "connected");
  const hasActiveChat = useStore((s) => s.activeChat !== null);
  const actions = chatActions();

  const id = useId();
  const folderId = `${id}-folder`;
  const rememberedId = `${id}-remembered`;
  const errorId = `${id}-error`;
  const sessionLabelId = `${id}-sessions`;
  const draft = props.draft;
  const setDraft = props.onDraftChange;
  const cleaned = cleanFolderInput(draft);
  const folderError = !checking && check && !check.ok && check.path === cleaned ? check : null;
  const run = (path: string) => {
    if (path && connected && !checking) void actions.checkFolder(path);
  };

  const folderItems = useMemo(() => folders.map((f) => ({ value: f, label: shortFolder(f) })), [folders]);
  // Sessions of both agents in one list, newest first, each tagged with its agent.
  const sessions: TaggedSession[] = useMemo(() => {
    if (!props.verified || props.verified.path !== folder) return [];
    return [
      ...props.verified.sessions.claude.map((x) => ({ ...x, agent: "claude" as AgentId })),
      ...props.verified.sessions.codex.map((x) => ({ ...x, agent: "codex" as AgentId })),
    ].sort((x, y) => y.updatedAt - x.updatedAt);
  }, [props.verified, folder]);
  const showSessions = !!props.verified && props.verified.path === folder;

  return (
    <div className="flex flex-col gap-x-[var(--ds-gap-group,16px)] gap-y-[var(--ds-vgap-group,20px)]">
      <Field
        htmlFor={folderId}
        label="Folder"
        hint={hasActiveChat && cleaned !== folder ? "Changing folders ends the current chat." : undefined}
      >
        <form
          className="flex gap-x-2 gap-y-[var(--ds-vspace-2)]"
          onSubmit={(e) => {
            e.preventDefault();
            run(cleaned);
          }}
        >
          <Input
            aria-invalid={folderError ? true : undefined}
            aria-describedby={folderError ? errorId : undefined}
            id={folderId}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text");
              if (/^\s*["']/.test(text)) {
                e.preventDefault();
                setDraft(cleanFolderInput(text));
              }
            }}
            placeholder="Paste a folder path"
            size="sm"
            spellCheck={false}
            value={draft}
          />
          <Button disabled={!connected || !cleaned || checking} size="sm" type="submit" variant="secondary">
            {checking ? "Checking…" : "Use folder"}
          </Button>
        </form>
        {folderError ? (
          <p id={errorId} className="text-destructive-foreground text-xs" role="alert">
            {folderError.error || "That folder cannot be used."} Edit the path or choose a remembered folder, then try again.
          </p>
        ) : null}
        {props.verified && cleaned !== folder ? (
          <div className="flex flex-col items-start gap-x-1 gap-y-[var(--ds-vspace-1)]">
            <Button size="xs" variant="link" onClick={() => setDraft(folder)}>Keep current folder</Button>
          </div>
        ) : null}
      </Field>

      {folderItems.length > 0 ? (
        <details className="text-xs text-muted-foreground [&>:not(summary)]:ms-1.5 [&>:not(summary)]:border-s [&>:not(summary)]:border-border [&>:not(summary)]:ps-3">
          <DisclosureSummary>Recent folders</DisclosureSummary>
          <div className="mt-[var(--ds-vspace-2)] flex flex-col gap-x-1 gap-y-[var(--ds-vspace-1)]">
          <Pick
            id={rememberedId}
            label="Recent folders"
            disabled={!connected || checking}
            items={folderItems}
            onChange={(v) => {
              setDraft(v);
              run(v);
            }}
            placeholder="Pick a remembered folder"
            value={folders.includes(folder) ? folder : null}
          />
          </div>
        </details>
      ) : null}

      {showSessions ? (
        <div className="flex flex-col gap-x-2 gap-y-[var(--ds-vspace-2)]">
          <div className="flex flex-col gap-x-1 gap-y-[var(--ds-vspace-1)]">
            <Label id={sessionLabelId}>Session</Label>
          </div>
          <SessionPicker
            sessions={sessions}
            conversations={conversations}
            value={props.picked}
            onPick={props.onPick}
            disabled={checking}
            aria-labelledby={sessionLabelId}
          />
        </div>
      ) : null}
    </div>
  );
}

function SetupPanel() {
  const placement = useStore((s) => s.settings.placement);
  const agent = useStore((s) => s.settings.agent);
  const mode = useStore((s) => s.settings.mode);
  const conversations = useStore((s) => s.conversations);
  const folder = useStore((s) => s.settings.folder);
  const agents = useStore((s) => s.agents);
  const connected = useStore((s) => s.connection === "connected");
  const check = useStore((s) => s.folderCheck);
  const checking = useStore((s) => s.folderChecking);
  const starting = useStore((s) => !!s.activeChat?.starting);
  const lastError = useStore((s) => s.lastError);
  const actions = chatActions();
  const contextId = useId();

  const [picked, setPicked] = useState<PickedSession>(null);
  const [folderDraft, setFolderDraft] = useState(folder);
  const [lastVerified, setLastVerified] = useState<FolderCheck | null>(null);
  const [folderListError, setFolderListError] = useState(false);
  // Only a successful folder change resets the session choice. A failed draft
  // leaves the previously verified folder and session available.
  useEffect(() => { setPicked(null); setFolderDraft(folder); }, [folder]);
  useEffect(() => { if (check?.ok) setLastVerified(check); }, [check]);
  const verified = check?.ok && check.path === folder ? check
    : check && check.path !== folder && lastVerified?.path === folder ? lastVerified : null;

  // Reconnect refreshes the current folder, preserving the choices still valid.
  useEffect(() => {
    if (!connected) return;
    setFolderListError(false);
    void actions.listFolders().catch(() => setFolderListError(true));
    if (folder) void actions.checkFolder(folder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const indexedPicked = picked ? conversations.find((conversation) => conversation.folder === folder && (
    picked.conversationId ? conversation.conversationId === picked.conversationId
      : conversation.mode === "native" && conversation.agent === picked.agent && conversation.sessionId === picked.id
  )) : undefined;
  const pickedAvailable = !picked || !!indexedPicked || (!picked.conversationId && !!verified?.sessions[picked.agent].some((session) => session.id === picked.id));
  const effectivePicked: PickedSession = indexedPicked
    ? { id: indexedPicked.conversationId, conversationId: indexedPicked.conversationId, mode: indexedPicked.mode, model: indexedPicked.model, agent: indexedPicked.agent, title: indexedPicked.title }
    : pickedAvailable ? picked : null;
  const effectiveAgent: AgentId = effectivePicked ? effectivePicked.agent : agent;
  const agentInstalled = !!agents?.[effectiveAgent]?.installed;
  const builtin = placement === "builtin";
  const unappliedFolder = cleanFolderInput(folderDraft) !== folder;
  const canStart = connected && !!verified && !unappliedFolder && agentInstalled && !checking && !starting;

  return (
    <div className="figlink-setup flex min-h-0 flex-1 flex-col overflow-y-auto">
      <section className="ds-section flex flex-col gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)]" aria-label="Chat location">
        <Segmented label="Chat location" onChange={(value) => actions.setSetting("placement", value)} options={PLACEMENT_OPTIONS} value={placement} />
      </section>

      {builtin ? (!connected ? <ConnectionCard /> : null) : <ExternalSection />}

      {builtin && connected ? (
        <>
          <section className="ds-section flex flex-col gap-x-[var(--ds-gap-group,16px)] gap-y-[var(--ds-vgap-group,20px)]" aria-label="Agent">
            <div className="flex flex-col gap-x-1 gap-y-[var(--ds-vspace-1)]">
              <AgentPicker
                onChange={(value) => { setPicked(null); actions.setSetting("agent", value); }}
                options={AGENT_OPTIONS.map((option) => ({ ...option, label: `${option.label}${agents && !agents[option.value].installed ? " (not installed)" : ""}` }))}
                value={effectiveAgent}
              />
              {!agents ? <p className="m-0 flex items-center gap-x-2 text-muted-foreground text-xs" role="status"><Spinner className="size-3 shrink-0" />Checking available agents…</p>
                : !agentInstalled ? <p className="text-muted-foreground text-xs">Choose an installed agent, or install {AGENT_NAMES[effectiveAgent]} on this computer and reconnect.</p>
                : null}
            </div>
          </section>

          {agentInstalled || effectivePicked !== null ? (
            <section className="ds-section flex flex-col gap-x-[var(--ds-gap-group,16px)] gap-y-[var(--ds-vgap-group,20px)]" aria-label="Workspace and session">
              {folderListError && !folderDraft.trim() ? <p className="text-muted-foreground text-xs" role="status">Recent folders unavailable. Enter a folder path.</p> : null}
              <FolderSection picked={effectivePicked} onPick={setPicked} verified={verified} draft={folderDraft} onDraftChange={setFolderDraft} />

              {verified && !unappliedFolder ? (
                <div className="flex flex-col gap-x-[var(--ds-gap-group,16px)] gap-y-[var(--ds-vgap-group,20px)]">
                  {!pickedAvailable ? <p className="text-muted-foreground text-xs" role="status">That session is no longer available. Start a new chat or choose another session.</p> : null}
                  {effectivePicked === null && (
                    <Field label="Context" htmlFor={contextId} hint={mode === "managed" ? "Switch agents and models within this chat." : "Agent and model stay fixed. Changing either starts a new chat."}>
                      <Pick
                        id={contextId}
                        label="Context"
                        value={mode || "native"}
                        items={[{ value: "managed", label: "FigLink chat" }, { value: "native", label: "Native session" }]}
                        disabled={starting || checking}
                        onChange={(value) => { if (value === "native" || value === "managed") actions.setSetting("mode", value); }}
                      />
                    </Field>
                  )}
                  <div className="flex flex-col gap-x-1 gap-y-[var(--ds-vspace-1)]">
                    {lastError ? <p className="text-destructive-foreground text-xs" role="alert">{lastError} Try again, or choose another session.</p> : null}
                    <Button disabled={!canStart} className="w-full" size="default" onClick={() => {
                      void actions.startChat({
                        sessionId: effectivePicked?.conversationId ? undefined : effectivePicked?.id,
                        conversationId: effectivePicked?.conversationId,
                        mode: effectivePicked ? effectivePicked.mode || "native" : mode || "native",
                        agent: effectiveAgent,
                        model: effectivePicked?.model,
                        title: effectivePicked?.title,
                      });
                    }}>
                      {starting ? "Starting…" : checking ? "Checking folder…" : effectivePicked ? "Resume chat" : "Start chat"}
                    </Button>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}
          <details className="ds-section text-xs text-muted-foreground [&>:not(summary)]:ms-1.5 [&>:not(summary)]:border-s [&>:not(summary)]:border-border [&>:not(summary)]:ps-3">
            <DisclosureSummary>Settings</DisclosureSummary>
            <div className="mt-[var(--ds-vgap-related,10px)] flex flex-col gap-x-[var(--ds-gap-group,16px)] gap-y-[var(--ds-vgap-group,20px)]">
              <div className="flex flex-col gap-x-1 gap-y-[var(--ds-vspace-1)]">
                <Label>Selection shortcut</Label>
                <ShortcutControl />
              </div>
            </div>
          </details>
        </>
      ) : null}
    </div>
  );
}

export { SetupPanel };
