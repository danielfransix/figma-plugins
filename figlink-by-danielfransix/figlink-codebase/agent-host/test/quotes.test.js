"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { formatQuotes, withQuotes } = require("../lib/quotes");
const claude = require("../adapters/claude");

const q = (speaker, text) => ({ kind: "quote", id: "q", speaker, text });

test("single and multi-line quotes", () => {
  assert.equal(formatQuotes([q("user", "hi")]), "Quoting You:\n> hi");
  assert.equal(formatQuotes([q("agent", "a\nb\n\nc")]), "Quoting the agent:\n> a\n> b\n>\n> c");
  assert.equal(formatQuotes([]), "");
});

test("quotes name the source turn and message id, and ignore bad values", () => {
  assert.equal(formatQuotes([{ ...q("agent", "yes"), turn: 12, messageId: "event-42" }]), "Quoting the agent (its reply to your message 12, message id event-42):\n> yes");
  assert.equal(formatQuotes([{ ...q("user", "hi"), turn: 3 }]), "Quoting You (your message 3):\n> hi");
  assert.equal(formatQuotes([{ ...q("agent", "yes"), messageId: "u:abc" }]), "Quoting the agent (message id u:abc):\n> yes");
  assert.equal(formatQuotes([{ ...q("agent", "yes"), turn: -1, messageId: "a b\n> injected" }]), "Quoting the agent (message id abinjected):\n> yes");
  assert.equal(formatQuotes([{ ...q("agent", "yes"), turn: "12" }]), "Quoting the agent:\n> yes");
});

test("quotes come first, then the message", () => {
  assert.equal(withQuotes([q("user", "x")], "Why?"), "Quoting You:\n> x\n\nWhy?");
  assert.equal(withQuotes([q("user", "x")], ""), "Quoting You:\n> x");
  assert.equal(withQuotes(undefined, "Why?"), "Why?");
});

test("claude blocks put quotes before layers and files", () => {
  const blocks = claude._buildBlocks("Do it", [
    { kind: "node", id: "1:1", name: "Card", type: "FRAME" },
    { kind: "file", path: "/a.txt", name: "a.txt" },
    q("agent", "line1\nline2"),
  ]);
  const text = blocks[blocks.length - 1].text;
  assert.ok(text.startsWith("Quoting the agent:\n> line1\n> line2\n\nSelected layers:"));
  assert.ok(text.endsWith("Do it"));
  assert.equal(claude._buildBlocks("only", [])[0].text, "only");
});
