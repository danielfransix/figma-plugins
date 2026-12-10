import { ArrowLeftIcon, InfoIcon, PlusIcon } from "@ds/ui/icons";
import type { ReactElement } from "react";
import { useState } from "react";
import { Popover, PopoverPopup, PopoverTrigger } from "@ds/ui/popover";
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
  const [linkOpen, setLinkOpen] = useState(false);
  const fileName = useStore((s) => s.fileInfo?.fileName);
  const hasKey = useStore((s) => !!effectiveFileKey(s));
  const chatTitle = chat.title || "New chat";
  const switching = !!chat.pendingSwitch;
  const workspaceDisabled = !connected || busy || chat.starting || switching;
  const workspaceReason = !connected ? "Reconnect before changing workspace."
    : switching ? "Finish or cancel the pending model switch before changing workspace."
    : busy ? "Finish or stop the current turn before changing workspace."
    : chat.starting ? "Wait for the chat to finish starting before changing workspace." : "";
  return (
    <header className="flex shrink-0 flex-col gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)] border-b px-[var(--ds-inset,16px)] py-[var(--ds-vspace-3)]">
      <div className="flex items-center gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)]">
        {onOpenSetup && (
          <IconButton variant="ghost" label="Back to workspace & sessions" tooltip={workspaceDisabled ? workspaceReason : "Back to workspace & sessions"} onClick={onOpenSetup} disabled={workspaceDisabled}>
            <ArrowLeftIcon />
          </IconButton>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-x-1">
          <h1 className="m-0 min-w-0 font-semibold text-sm leading-normal">
            {fileName ? (
              <Popover open={linkOpen} onOpenChange={setLinkOpen}>
                <Tooltip disabled={linkOpen}>
                  <TooltipTrigger
                    render={hasKey ? <span tabIndex={0} className="cursor-help" /> : (
                      <PopoverTrigger render={<button type="button" className="cursor-pointer text-inherit" aria-label={`${chatTitle}: File context and file link`} />} />
                    )}
                    className="group inline-flex min-w-0 max-w-full items-center gap-x-1 rounded-sm text-left align-top"
                  >
                    <span className="min-w-0 truncate">{chatTitle}</span>
                    <InfoIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground group-hover:text-foreground" />
                  </TooltipTrigger>
                  <TooltipPopup side="bottom" align="start">
                    <span className="block max-w-64 truncate" title={fileName}>Working in {fileName}</span>
                  </TooltipPopup>
                </Tooltip>
                {!hasKey && (
                  <PopoverPopup side="bottom" align="start" className="w-72 max-w-[calc(100vw-1rem)]">
                    <div className="flex min-w-0 flex-col gap-y-[var(--ds-vgap-related,10px)]">
                      <p className="m-0 truncate text-muted-foreground text-xs" title={fileName}>Working in {fileName}</p>
                      <details className="min-w-0 text-xs">
                        <DisclosureSummary>Add file link</DisclosureSummary>
                        <div className="mt-[var(--ds-vspace-2)]"><FileLinkField onSaved={() => setLinkOpen(false)} /></div>
                      </details>
                    </div>
                  </PopoverPopup>
                )}
              </Popover>
            ) : <span className="block truncate" title={chatTitle}>{chatTitle}</span>}
          </h1>
        </div>
        <IconButton variant="secondary" label="New chat" tooltip={switching ? "Finish or cancel the pending model switch before starting a new chat" : busy ? "Stop or finish the current turn before starting a new chat" : "Start a new conversation in this project. This chat stays in your session history."} onClick={onNewChat} disabled={!connected || busy || chat.starting || switching}>
          <PlusIcon />
        </IconButton>
      </div>

    </header>
  );
}
