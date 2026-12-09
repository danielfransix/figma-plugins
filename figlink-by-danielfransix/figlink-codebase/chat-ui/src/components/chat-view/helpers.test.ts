import test from "node:test";
import assert from "node:assert/strict";
import { basename, formatCost, formatTokens, formatUsage, limitChips, truncate, truncateResult } from "./text.ts";
import { displayToolName, formatToolInput, summarizeToolInput } from "./toolSummary.ts";
import { parseInline, splitMarkdown } from "./markdown.ts";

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

test("splitMarkdown blocks", () => {
  const b = splitMarkdown("Intro **x**\nmore\n\n- a\n- b\n\n1. one\n2. two\n\n```js\nconst a = 1;\n\nb();\n```\n\n# Title");
  assert.deepEqual(
    b.map((x) => x.type),
    ["paragraph", "list", "list", "code", "heading"],
  );
  assert.deepEqual((b[1] as any).items, ["a", "b"]);
  assert.equal((b[1] as any).ordered, false);
  assert.equal((b[2] as any).ordered, true);
  assert.equal((b[3] as any).code, "const a = 1;\n\nb();");
  assert.equal((b[3] as any).lang, "js");
  assert.equal((b[3] as any).closed, true);
});

test("splitMarkdown handles an unclosed fence while streaming", () => {
  const b = splitMarkdown("text\n```py\nprint(1)");
  assert.equal(b.length, 2);
  assert.equal((b[1] as any).closed, false);
  assert.equal((b[1] as any).code, "print(1)");
});

test("parseInline", () => {
  assert.deepEqual(parseInline("a `b` **c** d"), [
    { type: "text", text: "a " },
    { type: "code", text: "b" },
    { type: "text", text: " " },
    { type: "bold", text: "c" },
    { type: "text", text: " d" },
  ]);
  assert.deepEqual(parseInline("plain"), [{ type: "text", text: "plain" }]);
});
