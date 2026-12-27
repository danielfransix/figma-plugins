import test from "node:test";
import assert from "node:assert/strict";
import { basename, formatCost, formatTokens, formatUsage, limitChips, truncate, truncateResult } from "./text.ts";
import { displayToolName, formatToolInput, summarizeToolInput } from "./toolSummary.ts";

test("truncate", () => {
  assert.equal(truncate("hello", 10), "hello");
  assert.equal(truncate("hello world", 6), "hello\u2026");
});

test("truncateResult by lines and chars", () => {
  assert.deepEqual(truncateResult("a\nb", 100, 5), { text: "a\nb", truncated: false });
  assert.deepEqual(truncateResult("a\nb\nc", 100, 2), { text: "a\nb", truncated: true });
  assert.equal(truncateResult("x".repeat(50), 10).text.length, 10);
});

test("basename handles both separators and trailing slash", () => {
  assert.equal(basename("C:\\Users\\me\\proj\\"), "proj");
  assert.equal(basename("/a/b/c"), "c");
});

test("format usage", () => {
  assert.equal(formatTokens(950), "950");
  assert.equal(formatTokens(1500), "1.5k");
  assert.equal(formatTokens(25000), "25k");
  assert.equal(formatCost(0), "");
  assert.equal(formatCost(0.004), "<$0.01");
  assert.equal(formatUsage({ inputTokens: 0, outputTokens: 0, costUsd: 0 }), "");
  assert.match(formatUsage({ inputTokens: 1200, outputTokens: 300, costUsd: 0.05 }), /1\.2k in .* 300 out .* \$0\.05/);
});

test("limitChips", () => {
  assert.deepEqual(limitChips([1, 2, 3], 5), { shown: [1, 2, 3], more: 0 });
  assert.deepEqual(limitChips([1, 2, 3, 4, 5, 6, 7], 5), { shown: [1, 2, 3, 4, 5], more: 2 });
});

test("summarizeToolInput", () => {
  assert.equal(summarizeToolInput("Bash", { command: "ls -la\necho hi" }), "ls -la");
  assert.equal(summarizeToolInput("Read", { file_path: "/a/b.ts" }), "/a/b.ts");
  assert.equal(summarizeToolInput("Grep", { pattern: "foo", path: "src" }), "src");
  assert.equal(summarizeToolInput("X", {}), "");
  assert.equal(summarizeToolInput("X", null), "");
  assert.equal(summarizeToolInput("Bash", { command: "x".repeat(200) }, 20).length, 20);
  assert.equal(summarizeToolInput("X", { n: 1 }), '{"n":1}');
});

test("displayToolName and formatToolInput", () => {
  assert.equal(displayToolName("mcp__figlink__create_frame"), "create_frame");
  assert.equal(displayToolName("Bash"), "Bash");
  assert.equal(formatToolInput({ a: 1 }), '{\n  "a": 1\n}');
});
