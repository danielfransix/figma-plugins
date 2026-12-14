import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileImageTokens } from "./imageTokens.ts";
import type { ComposerValue } from "@ds/ui/composer";

const tok = (id: string): ComposerValue[number] => ({ type: "mention", id, label: id, trigger: "", kind: "image", text: "" });
const ids = (v: ComposerValue) => v.filter((p) => p.type !== "text").map((p) => (p as { id: string }).id);

test("a new image draft gets one chip and a trailing space", () => {
  const known = new Set<string>();
  const r = reconcileImageTokens([{ type: "text", text: "hi" }], [{ id: "a", name: "a.png" }], known);
  assert.deepEqual(ids(r.value), ["a"]);
  assert.equal((r.value.at(-1) as { text: string }).text, " ");
  // running again with the result changes nothing
  const again = reconcileImageTokens(r.value, [{ id: "a", name: "a.png" }], known);
  assert.equal(again.value, r.value);
  assert.deepEqual(again.remove, []);
});

test("deleting a chip from the text removes its draft", () => {
  const known = new Set(["a"]);
  const r = reconcileImageTokens([{ type: "text", text: "hi" }], [{ id: "a", name: "a.png" }], known);
  assert.deepEqual(r.remove, ["a"]);
});

test("removing the draft strips its chip", () => {
  const known = new Set(["a"]);
  const r = reconcileImageTokens([tok("a"), { type: "text", text: "x" }], [], known);
  assert.deepEqual(ids(r.value), []);
  assert.equal(known.size, 0);
});

test("switching chats: each chat keeps its own image when reconciled against its own text", () => {
  const known = new Set<string>();
  const A = [{ id: "a", name: "a.png" }];
  const B = [{ id: "b", name: "b.png" }];
  const valueA = reconcileImageTokens([{ type: "text", text: "A text" }], A, known).value;
  // Switch to B: the composer swaps to B's saved text (no chip yet) and the drafts are B's.
  const valueB = reconcileImageTokens([{ type: "text", text: "B text" }], B, known).value;
  assert.deepEqual(ids(valueB), ["b"]);
  // Back to A: A's saved text still holds its chip.
  const backA = reconcileImageTokens(valueA, A, known);
  assert.deepEqual(ids(backA.value), ["a"]);
  assert.deepEqual(backA.remove, []);
  // Back to B again.
  const backB = reconcileImageTokens(valueB, B, known);
  assert.deepEqual(ids(backB.value), ["b"]);
  assert.deepEqual(backB.remove, []);
});

test("a stale pairing (previous chat's text with the new chat's drafts) would corrupt both; the composer must not use it", () => {
  const known = new Set<string>();
  const valueA = reconcileImageTokens([], [{ id: "a", name: "a.png" }], known).value;
  const stale = reconcileImageTokens(valueA, [{ id: "b", name: "b.png" }], known);
  assert.deepEqual(ids(stale.value), ["b"], "A's chip is stripped and B's chip lands in A's text");
});
