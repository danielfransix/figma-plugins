import { test } from "node:test";
import assert from "node:assert/strict";
import { composerSubmitMode, isMacPlatform } from "./composer-keys.ts";

test("Enter queues or sends, Shift+Enter is a newline", () => {
  assert.equal(composerSubmitMode({ key: "Enter" }, false), "queue");
  assert.equal(composerSubmitMode({ key: "Enter", shiftKey: true }, false), "newline");
  assert.equal(composerSubmitMode({ key: "Enter", shiftKey: true, ctrlKey: true }, false), "newline");
});

test("Ctrl+Enter steers on Windows and Linux, Cmd+Enter on Mac", () => {
  assert.equal(composerSubmitMode({ key: "Enter", ctrlKey: true }, false), "steer");
  assert.equal(composerSubmitMode({ key: "Enter", metaKey: true }, false), null);
  assert.equal(composerSubmitMode({ key: "Enter", metaKey: true }, true), "steer");
  assert.equal(composerSubmitMode({ key: "Enter", ctrlKey: true }, true), null);
});

test("other keys, Alt+Enter and IME composition are not submits", () => {
  assert.equal(composerSubmitMode({ key: "a" }, false), null);
  assert.equal(composerSubmitMode({ key: "Enter", altKey: true }, false), null);
  assert.equal(composerSubmitMode({ key: "Enter", isComposing: true }, false), null);
  assert.equal(composerSubmitMode({ key: "Enter", keyCode: 229 }, false), null);
});

test("isMacPlatform", () => {
  assert.equal(isMacPlatform({ platform: "MacIntel" }), true);
  assert.equal(isMacPlatform({ platform: "Win32" }), false);
  assert.equal(isMacPlatform(undefined), false);
});
