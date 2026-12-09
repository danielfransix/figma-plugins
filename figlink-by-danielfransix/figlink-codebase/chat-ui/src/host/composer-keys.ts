// Pure key handling for the chat composer (no DOM types, so it runs under node --test).

export type SubmitMode = "queue" | "steer" | "newline" | null;

export type KeyLike = {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
};

/**
 * What a keydown in the composer means.
 * - "queue": plain Enter. Sends when the agent is idle, queues the message when it is busy.
 * - "steer": Ctrl+Enter (Cmd+Enter on Mac). Sends and interrupts the current turn; just sends when idle.
 * - "newline": Shift+Enter, leave it to the textarea.
 * - null: not a submit key (or IME composition in progress).
 */
export function composerSubmitMode(e: KeyLike, isMac: boolean): SubmitMode {
  if (e.key !== "Enter") return null;
  if (e.isComposing || e.keyCode === 229) return null;
  if (e.shiftKey) return "newline";
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mod) return "steer";
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  return "queue";
}

/** True on macOS/iOS, where the steer modifier is Cmd instead of Ctrl. */
export function isMacPlatform(nav: { platform?: string; userAgent?: string } | undefined): boolean {
  const p = (nav?.platform || nav?.userAgent || "").toLowerCase();
  return p.includes("mac") || p.includes("iphone") || p.includes("ipad");
}
