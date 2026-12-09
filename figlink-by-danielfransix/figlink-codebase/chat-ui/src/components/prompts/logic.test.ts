import { test } from "node:test";
import assert from "node:assert/strict";
import { answerFor, buildAnswers, emptyDraft, isComplete, summarizeToolInput, truncate } from "./logic.ts";
import type { Draft, PromptQuestion } from "./logic.ts";

const single: PromptQuestion = { question: "Pick one?", options: [{ label: "A" }, { label: "B" }] };
const multi: PromptQuestion = { question: "Pick many?", multiSelect: true, options: [{ label: "X" }, { label: "Y" }, { label: "Z" }] };
const d = (p: Partial<Draft>): Draft => ({ ...emptyDraft(), ...p });

test("single select answer is the label", () => {
  assert.equal(answerFor(single, d({ selected: ["B"] })), "B");
  assert.equal(answerFor(single, emptyDraft()), null);
});

test("single select custom text replaces option; empty custom is unanswered", () => {
  assert.equal(answerFor(single, d({ selected: ["A"], otherOn: true, other: "  mine " })), "mine");
  assert.equal(answerFor(single, d({ otherOn: true, other: "   " })), null);
  assert.equal(answerFor(single, d({ otherOn: false, other: "ignored" })), null);
});

test("multi select joins labels and custom text", () => {
  assert.equal(answerFor(multi, d({ selected: ["X", "Z"] })), "X, Z");
  assert.equal(answerFor(multi, d({ selected: ["Y"], otherOn: true, other: "extra" })), "Y, extra");
  assert.equal(answerFor(multi, d({ otherOn: true, other: "only" })), "only");
  assert.equal(answerFor(multi, d({ selected: [], otherOn: true, other: " " })), null);
});

test("buildAnswers keys by question text and requires all answered", () => {
  const qs = [single, multi];
  assert.equal(buildAnswers(qs, [d({ selected: ["A"] }), emptyDraft()]), null);
  assert.equal(isComplete(qs, [d({ selected: ["A"] })]), false);
  assert.deepEqual(buildAnswers(qs, [d({ selected: ["A"] }), d({ selected: ["X", "Y"], otherOn: true, other: "z!" })]), {
    "Pick one?": "A",
    "Pick many?": "X, Y, z!",
  });
  assert.equal(buildAnswers([], []), null);
});

test("summarize Bash, Write, Edit and others", () => {
  assert.deepEqual(summarizeToolInput("Bash", { command: "ls -la" }), { kind: "command", command: "ls -la" });
  assert.deepEqual(summarizeToolInput("Write", { file_path: "/a.ts", content: "hi" }), { kind: "file", path: "/a.ts", preview: "hi", previewLabel: "Content" });
  assert.deepEqual(summarizeToolInput("Edit", { file_path: "/a.ts", old_string: "a", new_string: "b" }), { kind: "file", path: "/a.ts", preview: "b", previewLabel: "New text" });
  assert.deepEqual(summarizeToolInput("Grep", { pattern: "x", n: 3, o: { a: 1 } }), {
    kind: "pairs",
    pairs: [{ key: "pattern", value: "x" }, { key: "n", value: "3" }, { key: "o", value: '{"a":1}' }],
  });
  assert.deepEqual(summarizeToolInput("X", null), { kind: "pairs", pairs: [] });
  assert.deepEqual(summarizeToolInput("X", "raw"), { kind: "pairs", pairs: [{ key: "input", value: "raw" }] });
});

test("truncate by chars and lines", () => {
  assert.deepEqual(truncate("short"), { text: "short", truncated: false });
  assert.equal(truncate("a\nb\nc", 100, 2).text, "a\nb");
  assert.equal(truncate("x".repeat(500), 10).truncated, true);
});
