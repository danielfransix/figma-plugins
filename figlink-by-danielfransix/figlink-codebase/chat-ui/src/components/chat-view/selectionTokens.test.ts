import test from "node:test";
import assert from "node:assert/strict";
import { reconcileSelectionTokens } from "./selectionTokens.ts";
const node = { id: "node-a", name: "Card" };
const ids = (value: ReturnType<typeof reconcileSelectionTokens>["value"]) => value.filter(part => part.type !== "text").map(part => part.id);
const text = (value: ReturnType<typeof reconcileSelectionTokens>["value"]) => value.map(part => part.type === "text" ? part.text : part.text ?? part.label).join("");

test("attaching a selection places its atomic chip at the saved composer caret without changing prompt text", () => {
 const result = reconcileSelectionTokens([{ type: "text", text: "Review this layout" }], [node], new Set(), 7);
 assert.deepEqual(result.value, [{type:"text",text:"Review "},{type:"mention",id:"node-a",label:"Card",trigger:"",kind:"selection",text:""},{type:"text",text:"this layout"}]);
 assert.equal(text(result.value), "Review this layout");
});
test("additional layers retain earlier chips and repeating a layer cannot duplicate it", () => {
 const known = new Set<string>();
 const first = reconcileSelectionTokens([], [node], known);
 const second = reconcileSelectionTokens(first.value, [node, {id:"node-b",name:"Footer"}], known);
 assert.deepEqual(ids(second.value), ["node-a","node-b"]);
 assert.equal(reconcileSelectionTokens(second.value, [node,{id:"node-b",name:"Footer"}], known).value, second.value);
});
test("deleting a chip removes its draft instead of reintroducing it; removing draft strips its token", () => {
 const known = new Set<string>();
 const first = reconcileSelectionTokens([], [node], known);
 assert.deepEqual(reconcileSelectionTokens([], [node], known).remove, [node.id]);
 assert.deepEqual(ids(reconcileSelectionTokens(first.value, [], known).value), []);
});
test("restored tokens stay intact, unrelated image tokens remain untouched and caret is clamped", () => {
 const image = {type:"mention" as const,id:"image-a",label:"Screenshot",trigger:"",kind:"image",text:""};
 const first = reconcileSelectionTokens([image, {type:"text",text:"hello"}], [node], new Set(), 999);
 assert.deepEqual(ids(first.value), ["image-a","node-a"]);
 const restored = reconcileSelectionTokens(first.value, [node], new Set());
 assert.equal(restored.value, first.value);
 assert.deepEqual(restored.remove, []);
 assert.equal(text(restored.value).trimEnd(), "hello");
});

test("selection-only drafts have a trailing editing space, not a placeholder over the chip", () => {
 const result = reconcileSelectionTokens([], [node], new Set());
 assert.deepEqual(result.value.at(-1), { type: "text", text: " " });
 assert.equal(text(result.value).trim(), "");
});

test("repeated attachment at the same saved caret keeps earlier chips first", () => {
 const known = new Set<string>();
 const first = reconcileSelectionTokens([{type:"text",text:"before after"}], [node], known, 7);
 const next = reconcileSelectionTokens(first.value, [node, {id:"node-b",name:"Footer"}], known, 7);
 assert.deepEqual(ids(next.value), ["node-a","node-b"]);
 assert.equal(text(next.value), "before after");
});
