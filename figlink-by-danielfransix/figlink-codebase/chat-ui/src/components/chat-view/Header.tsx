import { ChevronRightIcon, InfoIcon, PlusIcon, SettingsIcon } from "@ds/ui/icons";
import type { ReactElement } from "react";
import { useState } from "react";
import { Popover, PopoverPopup, PopoverTrigger } from "@ds/ui/popover";
import { ShortcutControl } from "@/components/shortcut/ShortcutControl.tsx";
import { Button } from "@ds/ui/button";
import { IconButton } from "@ds/ui/icon-button";
import { DisclosureSummary } from "@ds/ui/disclosure";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@ds/ui/tooltip";
import type { ActiveChat } from "@/host/store.ts";
import { effectiveFileKey } from "@/host/store.ts";
import { useStore } from "@/host/useStore.ts";
import { FileLinkField } from "./CommentPicker.tsx";

export function Header({
  chat,
  onNewChat,
  connected = true,
  onOpenSetup,
}: {
  chat: ActiveChat;
  folder: string;
  onNewChat: () => void;
  connected?: boolean;
  onOpenSetup?: () => void;
}): ReactElement {
  const busy = !chat.resumeError && !chat.starting && (chat.state === "busy" || chat.preparing);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const fileName = useStore((s) => s.fileInfo?.fileName);
  const hasKey = useStore((s) => !!effectiveFileKey(s));
  const switching = !!chat.pendingSwitch;
  const workspaceDisabled = !connected || busy || chat.starting || switching;
  const workspaceReason = !connected ? "Reconnect before changing workspace."
    : switching ? "Finish or cancel the pending model switch before changing workspace."
    : busy ? "Finish or stop the current turn before changing workspace."
    : chat.starting ? "Wait for the chat to finish starting before changing workspace." : "";
  return (
    <header className="flex shrink-0 flex-col gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)] border-b px-[var(--ds-inset,16px)] py-[var(--ds-vspace-3)]">
      <div className="flex items-center gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)]">
        <div className="flex min-w-0 flex-1 items-center gap-x-1">
          <h1 className="m-0 min-w-0 truncate font-semibold text-sm leading-normal" title={chat.title || "New chat"}>
            {chat.title || "New chat"}
          </h1>
          {fileName && (hasKey ? (
            <Tooltip>
              <TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="File context" className="ds-info-trigger shrink-0" />}>
                <InfoIcon />
              </TooltipTrigger>
              <TooltipPopup side="bottom" align="start"><span className="block max-w-64 truncate" title={fileName}>Working in {fileName}</span></TooltipPopup>
            </Tooltip>
          ) : (
            <Popover open={linkOpen} onOpenChange={setLinkOpen}>
              <PopoverTrigger render={<Button variant="ghost" size="icon-xs" aria-label="File context and file link" className="ds-info-trigger shrink-0" />}>
                <InfoIcon />
              </PopoverTrigger>
              <PopoverPopup side="bottom" align="start" className="w-72 max-w-[calc(100vw-1rem)]">
                <div className="flex min-w-0 flex-col gap-y-[var(--ds-vgap-related,10px)]">
                  <p className="m-0 truncate text-muted-foreground text-xs" title={fileName}>Working in {fileName}</p>
                  <details className="min-w-0 text-xs">
                    <DisclosureSummary>Add file link</DisclosureSummary>
                    <div className="mt-[var(--ds-vspace-2)]"><FileLinkField onSaved={() => setLinkOpen(false)} /></div>
                  </details>
                </div>
              </PopoverPopup>
            </Popover>
          ))}
        </div>
        <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
          <PopoverTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Chat settings" title="Chat settings" />}>
            <SettingsIcon />
          </PopoverTrigger>
          <PopoverPopup align="end" className="w-72 max-w-[calc(100vw-1rem)]">
            <div className="flex flex-col gap-0">
              {onOpenSetup && (
                <div className="border-b border-[var(--ds-border)] pb-[var(--ds-inset,16px)]">
                  <Tooltip disabled={!workspaceDisabled}>
                    <TooltipTrigger
                      render={<span className="flex w-full rounded-sm" />}
                      tabIndex={workspaceDisabled ? 0 : -1}
                      role={workspaceDisabled ? "button" : undefined}
                      aria-label={workspaceDisabled ? "Workspace & sessions" : undefined}
                      aria-disabled={workspaceDisabled || undefined}
                    >
                      <Button variant="ghost" size="sm" className="h-auto w-full justify-start px-0 py-0 sm:h-auto" disabled={workspaceDisabled} onClick={() => { setSettingsOpen(false); onOpenSetup(); }}>
                        <SettingsIcon />
                        <span className="min-w-0 flex-1 truncate text-left">Workspace &amp; sessions</span>
                        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipPopup side="left" align="start">{workspaceReason}</TooltipPopup>
                  </Tooltip>
                </div>
              )}
              <div className={"flex flex-col gap-x-2 gap-y-[var(--ds-vspace-2)]" + (onOpenSetup ? " pt-[var(--ds-inset,16px)]" : "")}>
              <h2 className="m-0 font-semibold text-sm">Keyboard shortcut</h2>
              <ShortcutControl />
              </div>
            </div>
          </PopoverPopup>
        </Popover>
        <IconButton variant="secondary" label="New chat" tooltip={switching ? "Finish or cancel the pending model switch before starting a new chat" : busy ? "Stop or finish the current turn before starting a new chat" : "Start a new conversation in this project. This chat stays in your session history."} onClick={onNewChat} disabled={!connected || busy || chat.starting || switching}>
          <PlusIcon />
        </IconButton>
      </div>

    </header>
  );
}
