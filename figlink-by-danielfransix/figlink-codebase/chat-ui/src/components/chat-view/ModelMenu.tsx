import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, InfoIcon, SearchIcon, XIcon } from "@ds/ui/icons";
import { useMemo, useState } from "react";
import type { ReactElement, ReactNode, SyntheticEvent } from "react";
import { Button } from "@ds/ui/button";
import { IconButton } from "@ds/ui/icon-button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "@ds/ui/dialog";
import { Input } from "@ds/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "@ds/ui/popover";
import { Tabs, TabsList, TabsTab } from "@ds/ui/tabs";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@ds/ui/tooltip";
import type { AgentId } from "@/host/protocol.ts";
import { chatActions, useStore } from "@/host/useStore.ts";
import { cn } from "@ds/lib/utils";
import { AgentIcon } from "./AgentIcon.tsx";
import {
  AGENT_LABELS,
  CLAUDE_FALLBACK_MODELS,
  CODEX_PERMISSION_NOTE,
  PERMISSION_ITEMS,
  TRANSPORT_ITEMS,
  effortLabel,
  filterModels,
  modelLabel,
  permissionLabel,
  triggerLabel,
} from "./modelMenu.ts";

type View = "main" | "more" | "reasoning" | "permissions" | "transport";

// Popup content is portalled, but React events still bubble to the composer form, which would steal focus.
const isolate = { onMouseDown: (e: SyntheticEvent) => e.stopPropagation(), onClick: (e: SyntheticEvent) => e.stopPropagation(), onKeyDown: (e: SyntheticEvent) => e.stopPropagation() };

const rowClass =
  "flex min-h-8 w-full cursor-pointer items-center gap-x-2 gap-y-[var(--ds-vspace-2)] rounded-lg px-2 py-1 text-start text-[var(--ds-overlay-text)] text-sm enabled:hover:text-muted-foreground enabled:active:text-muted-foreground disabled:cursor-default disabled:opacity-50";

function Row({ children, onClick, disabled, selected }: { children: ReactNode; onClick: () => void; disabled?: boolean; selected?: boolean }) {
  return (
    <button type="button" className={cn(rowClass, selected && "bg-[var(--ds-overlay-selected)] text-[var(--ds-overlay-text)] enabled:hover:bg-[var(--ds-selected-hover)]")} onClick={onClick} disabled={disabled} aria-pressed={selected}>
      {children}
    </button>
  );
}

function Check({ on }: { on: boolean }) {
  return <span aria-hidden="true" className="ms-auto flex size-4 shrink-0 items-center justify-center">{on ? <CheckIcon className="size-4" /> : null}</span>;
}

function NavRow({ label, value, onClick }: { label: string; value: string; onClick: () => void }) {
  return (
    <Row onClick={onClick}>
      <span className="font-medium">{label}</span>
      <span className="ms-auto min-w-0 truncate text-muted-foreground">{value}</span>
      <ChevronDownIcon className="size-4 shrink-0 -rotate-90 opacity-70" />
    </Row>
  );
}

function SubHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <button type="button" onClick={onBack} className="mb-[var(--ds-vspace-1)] flex w-full cursor-pointer items-center gap-x-1.5 gap-y-[calc(6px*var(--ds-vertical-space-scale,1.25))] rounded-lg px-1.5 py-1 text-start font-medium text-[var(--ds-overlay-text)] text-sm hover:text-muted-foreground active:text-muted-foreground">
      <ChevronLeftIcon className="size-4" />
      {title}
    </button>
  );
}

export function ModelMenu({ hasMessages, disabled = false, agentSwitchDisabled = false }: { hasMessages: boolean; disabled?: boolean; agentSwitchDisabled?: boolean }): ReactElement {
  const activeChatId = useStore((s) => s.activeChat?.chatId ?? null);
  const mode = useStore((s) => s.activeChat ? (s.activeChat.mode ?? "native") : (s.settings.mode ?? "native"));
  const activeAgent = useStore((s) => s.activeChat?.agent ?? s.settings.agent);
  const activeModel = useStore((s) => s.activeChat?.model ?? s.settings.model[s.activeChat?.agent ?? s.settings.agent]);
  const effort = useStore((s) => s.activeChat?.effort ?? s.settings.effort[s.activeChat?.agent ?? s.settings.agent]);
  const permissionMode = useStore((s) => s.activeChat?.permissionMode ?? s.settings.permissionMode);
  const transport = useStore((s) => s.activeChat?.transport ?? s.settings.transport);
  const pendingSwitch = useStore((s) => s.activeChat?.pendingSwitch ?? null);
  const claudeModels = useStore((s) => s.models.claude);
  const codexModels = useStore((s) => s.models.codex);
  const agents = useStore((s) => s.agents);
  const actions = chatActions();

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("main");
  const [query, setQuery] = useState("");
  const [custom, setCustom] = useState("");
  const [catalogAgent, setCatalogAgent] = useState<AgentId | null>(null);
  const [replacement, setReplacement] = useState<{ agent: AgentId; model: string } | null>(null);
  const [changing, setChanging] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState<string | null>(null);

  const agent = catalogAgent ?? activeAgent;
  const models = agent === "claude" ? (claudeModels.length ? claudeModels : CLAUDE_FALLBACK_MODELS) : codexModels;
  const activeModels = activeAgent === "claude" ? (claudeModels.length ? claudeModels : CLAUDE_FALLBACK_MODELS) : codexModels;
  const model = agent === activeAgent ? activeModel : "";
  const current = models.find((item) => item.id === model);
  const efforts = current?.efforts ?? [];
  const shown = useMemo(() => filterModels(models, query), [models, query]);
  const customActive = agent === "claude" && !!model && !current;
  const routeLocked = disabled || changing || !!pendingSwitch || (mode === "native" && agentSwitchDisabled);
  const showMoreModels = agent === "claude" && !pendingSwitch;
  const showModelSettings = agent === activeAgent && !pendingSwitch;

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setView("main");
      setCatalogAgent(activeAgent);
      setQuery("");
      setCustom(activeAgent === "claude" && !activeModels.some((item) => item.id === activeModel) ? activeModel : "");
      setReloadError(null);
      setChangeError(null);
    }
  };
  const done = () => setOpen(false);

  const chooseAgent = (next: AgentId) => {
    if (disabled || changing || pendingSwitch || next === agent) return;
    setCatalogAgent(next);
    setQuery("");
    setCustom("");
    setReloadError(null);
  };

  const applyModelChange = async (nextAgent: AgentId, nextModel: string) => {
    if (routeLocked) return;
    setChanging(true);
    setChangeError(null);
    try {
      const accepted = await actions.requestModelChange(nextAgent, nextModel);
      if (accepted) { setReplacement(null); done(); }
      else setChangeError("The model change was not confirmed. Your draft is kept.");
    } catch {
      setChangeError("The model change was not confirmed. Reconnect or try again.");
    } finally { setChanging(false); }
  };

  const chooseModel = (nextModel: string) => {
    if (routeLocked || !nextModel.trim()) return;
    if (agent === activeAgent && nextModel === activeModel) { done(); return; }
    if (mode === "native" && activeChatId && hasMessages) {
      setReplacement({ agent, model: nextModel });
      setChangeError(null);
      done();
      return;
    }
    void applyModelChange(agent, nextModel);
  };

  const cancelPendingSwitch = async () => {
    if (disabled || cancelling) return;
    setCancelling(true);
    setChangeError(null);
    try {
      if (!await actions.cancelSwitch()) setChangeError("The switch could not be cancelled. Reconnect or try again.");
    } catch {
      setChangeError("The switch could not be cancelled. Reconnect or try again.");
    } finally { setCancelling(false); }
  };

  const label = triggerLabel(activeModels, activeModel, effort);
  const pendingModels = pendingSwitch?.agent === "codex" ? codexModels : claudeModels;
  const pendingLabel = pendingSwitch ? AGENT_LABELS[pendingSwitch.agent] + " · " + modelLabel(pendingModels, pendingSwitch.model) : "";

  return (
    <>
      <Popover open={!disabled && open} onOpenChange={onOpenChange}>
        <PopoverTrigger
          render={
            <Button type="button" variant="ghost" size="xs" disabled={disabled} className="max-w-full min-w-0 justify-start gap-x-1.5 gap-y-[calc(6px*var(--ds-vertical-space-scale,1.25))] px-1.5 font-normal text-muted-foreground" aria-label={`Model: ${label}, ${mode === "managed" ? "FigLink chat" : "Native session"}${pendingSwitch ? ", switch pending" : ""}`} title="Model, reasoning and permissions" />
          }
        >
          <AgentIcon agent={activeAgent} className="size-3.5" />
          <span className="min-w-0 truncate">{label}{pendingSwitch ? " · pending" : ""}</span>
          <ChevronDownIcon className="size-3 opacity-60" />
        </PopoverTrigger>
        <PopoverPopup side="top" align="start" inset="compact" className="w-72 max-w-[calc(100vw-1rem)] rounded-[calc(var(--radius-lg)+var(--ds-space-3,12px))]">
          <div className="flex min-w-0 flex-col gap-y-[var(--ds-vspace-1)]" {...isolate}>
            {view === "main" && (
              <>
                <Tabs value={agent} onValueChange={(v) => chooseAgent(v as AgentId)}>
                  <TabsList size="sm" className="w-full" aria-label="Agent">
                    {(["claude", "codex"] as AgentId[]).map((a) => (
                      <TabsTab key={a} value={a} disabled={changing || !!pendingSwitch || (!!agents && !agents[a].installed)} className="flex-1 gap-x-1.5 gap-y-[calc(6px*var(--ds-vertical-space-scale,1.25))]" title={agents && !agents[a].installed ? `${AGENT_LABELS[a]} is not installed` : AGENT_LABELS[a]}>
                        <AgentIcon agent={a} className="size-3.5" />
                        <span className="text-xs">{AGENT_LABELS[a]}</span>
                      </TabsTab>
                    ))}
                  </TabsList>
                </Tabs>
                <div className="flex items-center gap-x-1 px-2 text-muted-foreground text-xs">
                  <span>{mode === "native" && activeChatId ? "Another agent or model starts a new chat." : "Models"}</span>
                  <Tooltip>
                    <TooltipTrigger render={<Button type="button" size="icon-xs" variant="ghost" className="ds-info-trigger" aria-label="When changes apply" />}>
                      <InfoIcon className="size-3.5" />
                    </TooltipTrigger>
                    <TooltipPopup className="max-w-56">{mode === "managed" ? "FigLink keeps this chat’s context. Agent and model switches wait for accepted work to finish." : "This native session keeps its agent and model. Other supported settings apply to a later message."}</TooltipPopup>
                  </Tooltip>
                </div>
                  <div className="relative min-w-0">
                    <Input size="sm" aria-label="Search models" placeholder="Search models" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} className="[&>[data-slot=input]]:ps-8" />
                    <SearchIcon aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  </div>
                <div className="flex max-h-48 flex-col overflow-y-auto" role="group" aria-label="Models">
                  {shown.map((m) => (
                    <Row
                      key={m.id}
                      selected={agent === activeAgent && m.id === activeModel}
                      disabled={routeLocked}
                      onClick={() => chooseModel(m.id)}
                    >
                      <span className="min-w-0 flex-1 truncate" title={m.description}>
                        {m.label || m.id}
                      </span>
                      <Check on={agent === activeAgent && m.id === activeModel} />
                    </Row>
                  ))}
                  {shown.length === 0 && (
                    <div className="flex flex-col gap-x-2 gap-y-[var(--ds-vspace-2)] px-2 py-2">
                      <p className="m-0 text-muted-foreground text-xs" role="status">{reloadError || (models.length === 0 ? "No models are available yet." : "No models match this search.")}</p>
                      {models.length > 0 ? <IconButton size="icon-sm" variant="secondary" label="Clear search" onClick={() => setQuery("")}><XIcon /></IconButton> : (
                        <Button size="xs" variant="secondary" disabled={reloading || changing || !!pendingSwitch} onClick={async () => {
                          setReloading(true);
                          setReloadError(null);
                          try {
                            const loaded = await actions.listModels(agent);
                            if (loaded.length === 0) setReloadError("The host returned no models. Check the agent is signed in, then reload.");
                          } catch {
                            setReloadError("Models could not be loaded. Reconnect to the host and try again.");
                          } finally { setReloading(false); }
                        }}>{reloading ? "Loading…" : "Reload models"}</Button>
                      )}
                    </div>
                  )}
                </div>
                {(showMoreModels || showModelSettings) && <div aria-hidden="true" className="my-0.5 h-px bg-border" />}
                {showMoreModels && <NavRow label="More models" value={customActive ? model : ""} onClick={() => setView("more")} />}
                {showModelSettings && <>
                {efforts.length > 0 && <NavRow label="Reasoning" value={effortLabel(effort && efforts.includes(effort) ? effort : "")} onClick={() => setView("reasoning")} />}
                <NavRow label="Permissions" value={agent === "codex" && permissionMode === "manual" ? "Read only" : agent === "codex" && permissionMode === "plan" ? "Plan (read only)" : permissionLabel(permissionMode)} onClick={() => setView("permissions")} />
                <NavRow label="Transport" value={transport === "cli" ? "CLI" : "MCP"} onClick={() => setView("transport")} />
                </>}
              </>
            )}

            {view === "more" && (
              <>
                <SubHeader title="More models" onBack={() => setView("main")} />
                <form
                  className="flex flex-col gap-x-2 gap-y-[var(--ds-vspace-2)] px-1.5 pb-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const v = custom.trim();
                    if (!v) return;
                    chooseModel(v);
                  }}
                >
                  <Input disabled={routeLocked} size="sm" aria-label="Full model name" placeholder="Full model name" value={custom} onChange={(e) => setCustom(e.target.value)} spellCheck={false} autoFocus />
                  <p className="m-0 text-muted-foreground text-xs">Type a full model name, for example claude-opus-4-5. Press Enter to use it.</p>
                  <Button type="submit" size="sm" disabled={routeLocked || !custom.trim()}>
                    Use this model
                  </Button>
                </form>
              </>
            )}

            {view === "reasoning" && (
              <>
                <SubHeader title="Reasoning" onBack={() => setView("main")} />
                {["", ...efforts].map((e) => (
                  <Row
                    key={e || "default"}
                    selected={(effort || "") === e}
                    disabled={disabled || changing || !!pendingSwitch}
                    onClick={() => {
                      actions.configureChat({ effort: e });
                      done();
                    }}
                  >
                    {effortLabel(e)}
                    <Check on={(effort || "") === e} />
                  </Row>
                ))}
              </>
            )}

            {view === "permissions" && (
              <>
                <SubHeader title="Permissions" onBack={() => setView("main")} />
                {PERMISSION_ITEMS.map((p) => (
                  <Row
                    key={p.value}
                    selected={p.value === permissionMode}
                    disabled={disabled || changing || !!pendingSwitch}
                    onClick={() => {
                      actions.configureChat({ permissionMode: p.value });
                      done();
                    }}
                  >
                    <span className="flex min-w-0 flex-1 flex-col py-0.5">
                      <span className="font-medium">{agent === "codex" && p.value === "manual" ? "Read only" : agent === "codex" && p.value === "plan" ? "Plan (read only)" : p.label}</span>
                      <span className="text-muted-foreground text-xs leading-snug">{agent === "codex" && (p.value === "manual" || p.value === "plan") ? "Inspect files without making changes. Codex cannot ask for approval in this chat." : p.description}</span>
                    </span>
                    <Check on={p.value === permissionMode} />
                  </Row>
                ))}
                {agent === "codex" && <p className="m-0 px-2 pt-1 pb-1.5 text-muted-foreground text-xs">{CODEX_PERMISSION_NOTE}</p>}
              </>
            )}

            {view === "transport" && (
              <>
                <SubHeader title="Transport" onBack={() => setView("main")} />
                {TRANSPORT_ITEMS.map((t) => (
                  <Row
                    key={t.value}
                    selected={t.value === transport}
                    disabled={disabled || changing || !!pendingSwitch}
                    onClick={() => {
                      actions.configureChat({ transport: t.value });
                      done();
                    }}
                  >
                    <span className="flex min-w-0 flex-1 flex-col py-0.5">
                      <span className="font-medium">{t.label}</span>
                      <span className="text-muted-foreground text-xs leading-snug">{t.description}</span>
                    </span>
                    <Check on={t.value === transport} />
                  </Row>
                ))}
              </>
            )}
            {pendingSwitch && <div className="mt-[var(--ds-vspace-1)] flex min-w-0 flex-col gap-y-[var(--ds-vspace-1)] border-t border-[var(--ds-border)] px-2 pt-[var(--ds-vspace-2)]">
              <p className="m-0 break-words text-muted-foreground text-xs" role="status">Switch pending: {pendingLabel}</p>
              <Button size="xs" variant="ghost" className="w-fit" disabled={disabled || cancelling} onClick={() => void cancelPendingSwitch()}>{cancelling ? "Cancelling…" : "Cancel switch"}</Button>
            </div>}
            {changeError && <p className="m-0 px-2 text-destructive-foreground text-xs" role="alert">{changeError}</p>}
          </div>
        </PopoverPopup>
      </Popover>

      <Dialog open={replacement !== null} onOpenChange={(next) => { if (!next && !changing) setReplacement(null); }}>
        <DialogPopup className="max-w-sm" showCloseButton={false} {...isolate}>
          <DialogHeader>
            <DialogTitle>Start a new chat?</DialogTitle>
            <DialogDescription>
              {replacement ? AGENT_LABELS[replacement.agent] + " · " + modelLabel(replacement.agent === "claude" ? claudeModels : codexModels, replacement.model) : ""}. The current native session stays in your history.
            </DialogDescription>
          </DialogHeader>
          {changeError && <p className="m-0 text-destructive-foreground text-xs" role="alert">{changeError}</p>}
          <DialogFooter>
            <DialogClose render={<Button variant="secondary" disabled={changing} />}>Cancel</DialogClose>
            <Button disabled={disabled || changing || agentSwitchDisabled} onClick={() => { if (replacement) void applyModelChange(replacement.agent, replacement.model); }}>
              {changing ? "Starting…" : "Start new chat"}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
