import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

// Render the production TSX with its actual Markdown parser. Keep this bundle
// outside the checkout; Node's native TypeScript test runner does not parse JSX.
const root = fileURLToPath(new URL("../../../", import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), "figlink-markdown-test-"));
const bundle = path.join(scratch, "render.cjs");
after(() => rmSync(scratch, { recursive: true, force: true }));
buildSync({
  stdin: {
    contents: `
      import { createElement } from "react";
      import { renderToStaticMarkup } from "react-dom/server";
      import { Markdown } from ${JSON.stringify(path.join(root, "src/components/chat-view/Markdown.tsx"))};
      const input = JSON.parse(process.argv[2]);
      const attachments = (input.offsets || []).map((offset, index) => ({ offset,
        content: createElement("button", {"data-chip": index}, "Layer " + index) }));
      process.stdout.write(renderToStaticMarkup(createElement(Markdown,
        { text: input.text, attachments, compact: true, preserveWhitespace: true })));
    `,
    resolveDir: root,
    loader: "tsx",
  },
  outfile: bundle,
  bundle: true,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  alias: {
    "@ds": path.resolve(root, "../../../design-system/src/react"),
    react: path.join(root, "node_modules/react"),
    "react-dom": path.join(root, "node_modules/react-dom"),
  },
  nodePaths: [path.join(root, "node_modules")],
  logLevel: "silent",
});

function render(text: string, offsets: number[] = []): string {
  return execFileSync(process.execPath, [bundle, JSON.stringify({ text, offsets })], { encoding: "utf8" });
}

test("user messages render headings, emphasis, lists, tables and fenced code", () => {
  const html = render("# Heading\n\nUse **bold** and *emphasis*.\n\n- First\n- Second\n\n| Name | State |\n| --- | --- |\n| Panel | Ready |\n\n```ts\nconst count = 1;\n```");
  assert.match(html, /<h1[^>]*>Heading<\/h1>/);
  assert.match(html, /<strong[^>]*>bold<\/strong>/);
  assert.match(html, /<em[^>]*>emphasis<\/em>/);
  assert.match(html, /<ul[^>]*>\s*<li/);
  assert.match(html, /<table[^>]*>/);
  assert.match(html, /<pre[^>]*><code>const count = 1;/);
});

test("attachment slots preserve whole Markdown spans and source positions", () => {
  const text = "Use **this panel** and &amp; \\* here\nnext line";
  const html = render(text, [text.indexOf("panel"), text.indexOf(" here"), text.length]);
  assert.match(html, /<strong[^>]*>this <span><button data-chip="0">Layer 0<\/button><\/span>panel<\/strong>/);
  assert.match(html, /and &amp; \*<span><button data-chip="1"/);
  assert.match(html, /here\nnext line<span><button data-chip="2"/);
  assert.match(html, /whitespace-pre-wrap/);
});

test("interactive chips remain outside links and literal code", () => {
  const text = "[open panel](https://example.com) and `sample`\n\n```ts\nconst a = 1;\n```";
  const html = render(text, [3, text.indexOf("sample") + 2, text.indexOf("const") + 2]);
  assert.match(html, /<a[^>]*>open panel<\/a><span><button data-chip="0"/);
  assert.match(html, /<code[^>]*>sample<\/code><span><button data-chip="1"/);
  assert.doesNotMatch(html, /<a[^>]*>[^<]*<span><button/);
  assert.match(html, /const a = 1;/);
  assert.match(html, /<button data-chip="2">Layer 2<\/button>/);
  assert.doesNotMatch(html, /<code[^>]*>[^<]*<button/);
});

test("chips inside encoded source characters and table delimiters keep valid content", () => {
  const html = render("A &amp; 😀 \\*\n\n| Name |\n| --- |\n| Panel |", [4, 9, 12, 27]);
  assert.match(html, /A &amp;<span><button data-chip="0"/);
  assert.match(html, /😀<span><button data-chip="1"/);
  assert.match(html, /\*<span><button data-chip="2"/);
  assert.match(html, /<table/);
  assert.doesNotMatch(html, /<tr[^>]*><p|<table[^>]*><p/);
  for (let index = 0; index < 4; index++) assert.equal(html.split(`data-chip="${index}"`).length - 1, 1);
});

test("empty, adjacent and boundary attachments render once in saved order", () => {
  const empty = render("", [0, 0]);
  assert.match(empty, /data-chip="0"[\s\S]*data-chip="1"/);
  const html = render("\nFirst\n\nSecond\n", [0, 6, 6, 15]);
  for (let index = 0; index < 4; index++) assert.equal(html.split(`data-chip="${index}"`).length - 1, 1);
  assert.match(html, /data-chip="1"[\s\S]*data-chip="2"/);
  assert.match(html, /First/);
  assert.match(html, /Second/);
});

test("Markdown cannot forge attachment slots or execute HTML and unsafe URLs", () => {
  const html = render('<span data-figlink-attachment="0">forged</span>\n\n<script>alert(1)</script>\n\n[unsafe](javascript:alert)\n\nSafe text', [0]);
  assert.equal(html.split('data-chip="0"').length - 1, 1);
  assert.doesNotMatch(html, /<script>|href="javascript:|<span data-figlink-attachment/);
  assert.match(html, /Safe text/);
});
