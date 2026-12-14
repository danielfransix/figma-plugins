import test from "node:test";
import assert from "node:assert/strict";
import { messageParts } from "./messageParts.ts";

test("chips keep their exact places around line breaks and adjacent chips", () => {
  assert.deepEqual(messageParts("\nUse this\n\nThen that\n", [0, 9, 9, 21]), [
    { kind: "attachment", index: 0 },
    { kind: "text", text: "\nUse this" },
    { kind: "attachment", index: 1 },
    { kind: "attachment", index: 2 },
    { kind: "text", text: "\n\nThen that\n" },
    { kind: "attachment", index: 3 },
  ]);
});

test("plain text, Unicode, and Markdown punctuation remain exactly as composed", () => {
  const text = "Use **this** 😀 here";
  const parts = messageParts(text, [16]);
  assert.deepEqual(parts, [
    { kind: "text", text: "Use **this** 😀 " },
    { kind: "attachment", index: 0 },
    { kind: "text", text: "here" },
  ]);
  assert.equal(parts.filter(part => part.kind === "text").map(part => part.text).join(""), text);
});
