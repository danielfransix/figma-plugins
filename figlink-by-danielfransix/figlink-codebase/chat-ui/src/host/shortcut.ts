// Keyboard shortcut helpers: parse, match and format. Pure (no DOM), unit-tested in shortcut.test.ts.
// A shortcut is stored as a string like "Mod+Alt+Shift+KeyA". Tokens: Mod (Cmd on Mac, Ctrl elsewhere),
// Ctrl, Meta (the "other" modifier on each platform), Alt, Shift, then a KeyboardEvent.code.

export const DEFAULT_ATTACH_SHORTCUT = "Alt+KeyA";

export type KeyLike = { code: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean };
export type ParsedShortcut = { mod: boolean; ctrl: boolean; meta: boolean; alt: boolean; shift: boolean; code: string };

const MODIFIER_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "OS",
  "AltGraph",
  "CapsLock",
  "Fn",
]);

export function isModifierCode(code: string): boolean {
  return MODIFIER_CODES.has(code);
}

/** Mac detection from navigator.platform, falling back to the user agent. */
export function detectMac(nav?: { platform?: string; userAgent?: string } | null): boolean {
  const n = nav ?? (typeof navigator !== "undefined" ? navigator : null);
  if (!n) return false;
  return /mac|iphone|ipad|ipod/i.test(n.platform || "") || (!n.platform && /mac/i.test(n.userAgent || ""));
}

export function parseShortcut(value: string): ParsedShortcut | null {
  if (typeof value !== "string" || !value) return null;
  const parts = value.split("+").filter(Boolean);
  if (parts.length < 2) return null;
  const code = parts[parts.length - 1];
  if (isModifierCode(code) || ["Mod", "Ctrl", "Meta", "Alt", "Shift"].includes(code)) return null;
  const out: ParsedShortcut = { mod: false, ctrl: false, meta: false, alt: false, shift: false, code };
  for (const p of parts.slice(0, -1)) {
    if (p === "Mod") out.mod = true;
    else if (p === "Ctrl") out.ctrl = true;
    else if (p === "Meta") out.meta = true;
    else if (p === "Alt") out.alt = true;
    else if (p === "Shift") out.shift = true;
    else return null;
  }
  if (!out.mod && !out.ctrl && !out.meta && !out.alt) return null;
  return out;
}

/** Does the key event press exactly this shortcut? Matches on event.code, never on the produced character. */
export function matchShortcut(e: KeyLike, value: string, mac: boolean): boolean {
  const s = parseShortcut(value);
  if (!s || e.code !== s.code) return false;
  const wantCtrl = s.ctrl || (s.mod && !mac);
  const wantMeta = s.meta || (s.mod && mac);
  return e.ctrlKey === wantCtrl && e.metaKey === wantMeta && e.altKey === s.alt && e.shiftKey === s.shift;
}

/**
 * Turn a key event into a stored shortcut. Returns null for bare modifier presses and for combinations with
 * no Ctrl/Cmd/Alt (Shift alone would only type capitals).
 */
export function shortcutFromEvent(e: KeyLike, mac: boolean): string | null {
  if (!e.code || isModifierCode(e.code)) return null;
  const parts: string[] = [];
  if (mac) {
    if (e.metaKey) parts.push("Mod");
    if (e.ctrlKey) parts.push("Ctrl");
  } else {
    if (e.ctrlKey) parts.push("Mod");
    if (e.metaKey) parts.push("Meta");
  }
  if (e.altKey) parts.push("Alt");
  if (parts.length === 0) return null;
  if (e.shiftKey) parts.push("Shift");
  parts.push(e.code);
  return parts.join("+");
}

const KEY_LABELS: Record<string, string> = {
  Space: "Space",
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Del",
  Escape: "Esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Backquote: "`",
};

export function keyLabel(code: string): string {
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return "Num " + code.slice(6);
  return code;
}

/** Display text: "Alt+A" on Windows and Linux, "⌃⌥⇧⌘A" on Mac. */
export function formatShortcut(value: string, mac: boolean): string {
  const s = parseShortcut(value);
  if (!s) return "";
  const key = keyLabel(s.code);
  if (mac) {
    const ctrl = s.ctrl;
    const cmd = s.mod || s.meta;
    return (ctrl ? "⌃" : "") + (s.alt ? "⌥" : "") + (s.shift ? "⇧" : "") + (cmd ? "⌘" : "") + key;
  }
  const parts: string[] = [];
  if (s.mod || s.ctrl) parts.push("Ctrl");
  if (s.meta) parts.push("Win");
  if (s.alt) parts.push("Alt");
  if (s.shift) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}
