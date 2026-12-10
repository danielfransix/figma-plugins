import { useEffect, useId, useState } from "react";
import type { ReactElement } from "react";
import { IconButton } from "@ds/ui/icon-button";
import { EditIcon, ResetIcon, XIcon } from "@ds/ui/icons";
import { Tooltip, TooltipPopup, TooltipProvider, TooltipTrigger } from "@ds/ui/tooltip";
import { DEFAULT_ATTACH_SHORTCUT, shortcutFromEvent } from "@/host/shortcut.ts";
import { chatActions } from "@/host/useStore.ts";
import { useAttachShortcutLabel, useIsMac } from "./useShortcut.ts";

/** Shows the attach-selection shortcut with icon buttons: Change (records the next combination) and Reset, each labelled by a tooltip. */
export function ShortcutControl(): ReactElement {
  const { value, label } = useAttachShortcutLabel();
  const mac = useIsMac();
  const [recording, setRecording] = useState(false);
  const hintId = useId();
  const hint = recording
    ? "Hold at least one modifier (Ctrl, Alt, Cmd) and press a key. Esc cancels; Tab leaves recording."
    : "Attaches the current Figma selection to your message.";

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      const plainKey = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
      if (e.code === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        // Recording must not trap keyboard focus. Let Tab / Shift+Tab continue.
        setRecording(false);
        return;
      }
      if (plainKey && (e.code === "Enter" || e.code === "Space") &&
          e.target instanceof HTMLElement && e.target.closest("[data-shortcut-record-toggle]")) {
        // Preserve native keyboard activation of the visible Cancel button.
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setRecording(false);
        return;
      }
      const next = shortcutFromEvent(e, mac); // null for bare modifiers and for keys without a modifier
      if (!next) return;
      chatActions().setSetting("attachShortcut", next);
      setRecording(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, mac]);

  return (
    <div className="flex flex-col gap-x-2 gap-y-[var(--ds-vspace-2)]">
      <div className="flex items-center gap-x-2 gap-y-[var(--ds-vspace-2)]">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger render={<kbd tabIndex={0} className="flex h-8 min-w-0 flex-1 items-center truncate rounded-md border border-transparent bg-[var(--ds-control-bg)] px-2 font-medium font-sans text-sm hover:border-[var(--ds-border-strong)] sm:h-7" aria-live="polite" aria-atomic="true" />}>
              {recording ? "Press the new shortcut..." : label}
            </TooltipTrigger>
            <TooltipPopup className="max-w-64">{hint}</TooltipPopup>
          </Tooltip>
        </TooltipProvider>
        <IconButton size="icon-sm" label={recording ? "Cancel shortcut recording" : "Change attach-selection shortcut"} tooltip={recording ? "Cancel" : "Change"} data-shortcut-record-toggle="" aria-pressed={recording} aria-describedby={hintId} onClick={() => setRecording((r) => !r)}>
          {recording ? <XIcon className="size-4" /> : <EditIcon className="size-4 scale-110" />}
        </IconButton>
        <IconButton size="icon-sm" label="Reset attach-selection shortcut" tooltip="Reset" disabled={recording || value === DEFAULT_ATTACH_SHORTCUT} onClick={() => chatActions().setSetting("attachShortcut", DEFAULT_ATTACH_SHORTCUT)}>
          <ResetIcon className="size-4" />
        </IconButton>
      </div>
      <p id={hintId} className={recording ? "m-0 text-muted-foreground text-xs" : "sr-only"}>{hint}</p>
    </div>
  );
}
