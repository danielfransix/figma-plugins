import test from "node:test";
import assert from "node:assert/strict";
import { copyReplyText, formatReplyTimestamp } from "../components/chat-view/reply-actions.ts";

test("copy keeps the exact Markdown reply and reports clipboard completion", async () => {
  const reply = "## Result\n\n- **Keep formatting**\n- [Source](https://example.com)\n\n```ts\nconst x = 1;\n```";
  const written: string[] = [];
  const result = await copyReplyText(reply, { navigator: { clipboard: { writeText: async text => { written.push(text); } } } });
  assert.equal(result, true);
  assert.deepEqual(written, [reply]);
});

function fallbackDocument(success: unknown) {
  let copiedText: string | undefined;
  let removed = false;
  let restoredFocus = false;
  const textarea = { value: "", readOnly: false, style: {}, setAttribute() {}, focus() {}, select() {}, remove() { removed = true; } };
  const doc = {
    body: { appendChild() {} },
    activeElement: { focus() { restoredFocus = true; } },
    createElement: () => textarea,
    execCommand: (command: string) => { assert.equal(command, "copy"); copiedText = textarea.value; return success; },
    getSelection: () => null,
  } as unknown as Document;
  return { doc, copied: () => copiedText, removed: () => removed, restored: () => restoredFocus };
}

test("clipboard denial falls back to DOM copying and cleans up temporary controls", async () => {
  const f = fallbackDocument(true);
  assert.equal(await copyReplyText("Full reply\nSecond line", {
    navigator: { clipboard: { writeText: async () => { throw new Error("denied"); } } }, document: f.doc,
  }), true);
  assert.equal(f.copied(), "Full reply\nSecond line");
  assert.equal(f.removed(), true);
  assert.equal(f.restored(), true);
});

test("copy never reports success when all clipboard routes fail", async () => {
  for (const result of [false, undefined, "true"]) {
    const f = fallbackDocument(result);
    assert.equal(await copyReplyText("reply", { navigator: {}, document: f.doc }), false);
    assert.equal(f.removed(), true);
  }
  assert.equal(await copyReplyText("reply", { navigator: {}, document: undefined }), false);
});

test("timestamp preserves the reply's recorded instant with display and accessible text", () => {
  const iso = "2026-12-11T08:15:00.000Z";
  const fromString = formatReplyTimestamp(iso);
  const fromNumber = formatReplyTimestamp(Date.parse(iso));
  assert.ok(fromString);
  assert.equal(fromString.dateTime, iso);
  assert.ok(fromString.label.length);
  assert.ok(fromString.title.length);
  assert.deepEqual(fromNumber, fromString);
  assert.equal(formatReplyTimestamp("2026-12-11T09:15:00+01:00")?.dateTime, iso);
});

test("unknown or malformed timestamps stay absent instead of showing the current time", () => {
  for (const value of [undefined, "", "not-a-date", Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(formatReplyTimestamp(value), null);
  }
  assert.equal(formatReplyTimestamp(0)?.dateTime, "1970-01-01T00:00:00.000Z");
});
