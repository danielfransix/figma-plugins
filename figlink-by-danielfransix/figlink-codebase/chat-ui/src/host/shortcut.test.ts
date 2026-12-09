import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ATTACH_SHORTCUT,
  detectMac,
  formatShortcut,
  keyLabel,
  matchShortcut,
  parseShortcut,
  shortcutFromEvent,
} from "./shortcut.ts";

const ev = (code: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
  code,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

test("parseShortcut accepts the default and rejects junk", () => {
  assert.deepEqual(parseShortcut(DEFAULT_ATTACH_SHORTCUT), { mod: false, ctrl: false, meta: false, alt: true, shift: false, code: "KeyA" });
  assert.equal(parseShortcut(""), null);
  assert.equal(parseShortcut("KeyA"), null);
  assert.equal(parseShortcut("Shift+KeyA"), null);
  assert.equal(parseShortcut("Mod+Foo+KeyA"), null);
  assert.equal(parseShortcut("Mod+ShiftLeft"), null);
});

test("matchShortcut: Mod is Ctrl on Windows and Cmd on Mac, matched by code", () => {
  const alt = ev("KeyA", { altKey: true });
  assert.equal(matchShortcut(alt, DEFAULT_ATTACH_SHORTCUT, false), true);
  assert.equal(matchShortcut(alt, DEFAULT_ATTACH_SHORTCUT, true), true);
  assert.equal(matchShortcut(ev("KeyB", { altKey: true }), DEFAULT_ATTACH_SHORTCUT, false), false);
  assert.equal(matchShortcut(ev("KeyA"), DEFAULT_ATTACH_SHORTCUT, false), false);
  assert.equal(matchShortcut(ev("KeyA", { altKey: true, shiftKey: true }), DEFAULT_ATTACH_SHORTCUT, false), false);
  assert.equal(matchShortcut(ev("KeyA", { altKey: true, ctrlKey: true }), DEFAULT_ATTACH_SHORTCUT, false), false);
  const win = ev("KeyA", { ctrlKey: true, altKey: true, shiftKey: true });
  const mac = ev("KeyA", { metaKey: true, altKey: true, shiftKey: true });
  assert.equal(matchShortcut(win, "Mod+Alt+Shift+KeyA", false), true);
  assert.equal(matchShortcut(mac, "Mod+Alt+Shift+KeyA", false), false);
  assert.equal(matchShortcut(mac, "Mod+Alt+Shift+KeyA", true), true);
  assert.equal(matchShortcut(win, "Mod+Alt+Shift+KeyA", true), false);
});

test("shortcutFromEvent records combinations and ignores bare modifiers", () => {
  assert.equal(shortcutFromEvent(ev("ControlLeft", { ctrlKey: true }), false), null);
  assert.equal(shortcutFromEvent(ev("ShiftLeft", { shiftKey: true }), false), null);
  assert.equal(shortcutFromEvent(ev("KeyK"), false), null);
  assert.equal(shortcutFromEvent(ev("KeyK", { shiftKey: true }), false), null);
  assert.equal(shortcutFromEvent(ev("KeyK", { ctrlKey: true }), false), "Mod+KeyK");
  assert.equal(shortcutFromEvent(ev("KeyK", { metaKey: true }), true), "Mod+KeyK");
  assert.equal(shortcutFromEvent(ev("KeyK", { ctrlKey: true }), true), "Ctrl+KeyK");
  assert.equal(shortcutFromEvent(ev("KeyK", { metaKey: true }), false), "Meta+KeyK");
  assert.equal(shortcutFromEvent(ev("Digit7", { ctrlKey: true, altKey: true, shiftKey: true }), false), "Mod+Alt+Shift+Digit7");
  // what was recorded matches the same press
  const press = ev("Digit7", { ctrlKey: true, altKey: true, shiftKey: true });
  assert.equal(matchShortcut(press, shortcutFromEvent(press, false)!, false), true);
});

test("formatShortcut uses symbols on Mac and words elsewhere", () => {
  assert.equal(formatShortcut(DEFAULT_ATTACH_SHORTCUT, false), "Alt+A");
  assert.equal(formatShortcut(DEFAULT_ATTACH_SHORTCUT, true), "⌥A");
  assert.equal(formatShortcut("Ctrl+Digit1", true), "⌃1");
  assert.equal(formatShortcut("Meta+Space", false), "Win+Space");
  assert.equal(formatShortcut("nope", false), "");
  assert.equal(keyLabel("ArrowUp"), "↑");
  assert.equal(keyLabel("F5"), "F5");
});

test("detectMac reads platform, then user agent", () => {
  assert.equal(detectMac({ platform: "MacIntel" }), true);
  assert.equal(detectMac({ platform: "Win32" }), false);
  assert.equal(detectMac({ platform: "", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)" }), true);
  assert.equal(detectMac({ platform: "Linux x86_64", userAgent: "X11" }), false);
  assert.equal(detectMac(null), typeof navigator !== "undefined" ? detectMac(navigator) : false);
});
