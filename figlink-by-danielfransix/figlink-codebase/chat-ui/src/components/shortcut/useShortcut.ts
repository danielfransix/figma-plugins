import { useEffect, useMemo, useRef } from "react";
import { DEFAULT_ATTACH_SHORTCUT, detectMac, formatShortcut, matchShortcut } from "@/host/shortcut.ts";
import { chatActions, useStore } from "@/host/useStore.ts";

export function useIsMac(): boolean {
  return useMemo(() => detectMac(), []);
}

/** Saved shortcut with its display text for this platform. */
export function useAttachShortcutLabel(): { value: string; label: string } {
  const saved = useStore((s) => s.settings.attachShortcut);
  const mac = useIsMac();
  const value = saved || DEFAULT_ATTACH_SHORTCUT;
  return { value, label: formatShortcut(value, mac) };
}

/**
 * Window-level keydown (capture phase, so it also fires inside the textarea). On a match nothing is typed and the
 * handler runs. Only mount this while the chat is visible.
 */
export function useAttachShortcut(onTrigger: () => void) {
  const { value } = useAttachShortcutLabel();
  const mac = useIsMac();
  const cb = useRef(onTrigger);
  cb.current = onTrigger;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || !matchShortcut(e, value, mac)) return;
      e.preventDefault();
      e.stopPropagation();
      cb.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [value, mac]);
}

export const attachSelectionNow = () => void chatActions().attachSelection();
