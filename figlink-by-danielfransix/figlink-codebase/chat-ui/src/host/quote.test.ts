import assert from "node:assert/strict";
import { test } from "node:test";
import { chipLabel, findBubble, MAX_QUOTE_CHARS, mergeQuote, normalizeQuote, quoteFromRange, quoteLabel } from "./quote.ts";
import type { NodeLike, RangeLike } from "./quote.ts";

const node = (tagName?: string, role?: string, parent?: NodeLike): NodeLike => ({
  tagName,
  parentNode: parent,
  childNodes: { length: 3 },
  getAttribute: (n) => (n === "data-message-role" ? role ?? null : null),
});
function range(s: NodeLike, e: NodeLike, text: string, onEnd?: (n: NodeLike) => string): RangeLike {
  return {
    startContainer: s, endContainer: e, toString: () => text,
    cloneRange() { const c = { ...this } as RangeLike; c.setEnd = (n) => { c.toString = () => onEnd?.(n) ?? text; }; return c; },
    setEnd() {},
  };
}

test("normalizeQuote trims, collapses and caps", () => {
  assert.equal(normalizeQuote("  a   b \r\n\n\n\n c  "), "a b\n\nc");
  assert.equal(normalizeQuote("   "), "");
  assert.equal(normalizeQuote("x".repeat(MAX_QUOTE_CHARS + 50)).length, MAX_QUOTE_CHARS);
});

test("mergeQuote dedupes by speaker and text", () => {
  const a: { speaker: "user" | "agent"; text: string } = { speaker: "user", text: "hi" };
  assert.equal(mergeQuote([a], { ...a }).length, 1);
  assert.equal(mergeQuote([a], { speaker: "agent", text: "hi" }).length, 2);
});

test("mergeQuote keeps the same text from different messages", () => {
  const a = { speaker: "agent" as const, text: "yes", messageId: "m1" };
  assert.equal(mergeQuote([a], { ...a }).length, 1);
  assert.equal(mergeQuote([a], { ...a, messageId: "m2" }).length, 2);
});

test("quoteFromRange carries the source message id from the bubble", () => {
  const bubble = { ...node("DIV", "assistant"), getAttribute: (n: string) => (n === "data-message-role" ? "assistant" : n === "data-message-id" ? "event-9" : null) };
  const text = node(undefined, undefined, bubble);
  assert.deepEqual(quoteFromRange(range(text, text, "picked")), { speaker: "agent", text: "picked", messageId: "event-9" });
  assert.deepEqual(quoteFromRange(range(node(undefined, undefined, node("DIV", "user")), node(undefined, undefined, node("DIV", "user")), "no id")), { speaker: "user", text: "no id" });
});

test("labels", () => {
  assert.equal(quoteLabel("user", "short"), "Quote from You: short");
  assert.equal(quoteLabel("agent", "a".repeat(50)), `Quote from Agent: ${"a".repeat(40)}…`);
  assert.equal(chipLabel(1), "1 selection");
  assert.equal(chipLabel(2), "2 selections");
});

test("findBubble finds the role and rejects controls", () => {
  const bubble = node("DIV", "assistant", node("DIV"));
  const p = node("P", undefined, bubble);
  assert.equal(findBubble(p)?.speaker, "agent");
  assert.equal(findBubble(node("DIV", "user"))?.speaker, "user");
  assert.equal(findBubble(node("BUTTON", undefined, bubble)), null);
  assert.equal(findBubble(node("TEXTAREA")), null);
  assert.equal(findBubble(null), null);
});

test("quoteFromRange: inside one bubble, outside, across bubbles", () => {
  const a = node("DIV", "assistant");
  const b = node("DIV", "user");
  const t1 = node("P", undefined, a);
  const t2 = node("P", undefined, a);
  assert.deepEqual(quoteFromRange(range(t1, t2, "  hello   world ")), { speaker: "agent", text: "hello world" });
  assert.equal(quoteFromRange(range(node("DIV"), node("DIV"), "composer text")), null);
  assert.equal(quoteFromRange(range(t1, t2, "  ")), null);
  const across = range(t1, node("P", undefined, b), "all", (n) => (n === a ? "clamped" : "wrong"));
  assert.deepEqual(quoteFromRange(across), { speaker: "agent", text: "clamped" });
  assert.equal(quoteFromRange(null), null);
});
