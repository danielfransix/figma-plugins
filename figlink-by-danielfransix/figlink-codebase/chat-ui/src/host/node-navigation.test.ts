import test from "node:test";
import assert from "node:assert/strict";
import { resolveNodeNavigation } from "./node-navigation.ts";

test("saved real file identity selects the layer in the current file", () => {
  assert.deepEqual(resolveNodeNavigation({ nodeId: "10:20", fileKey: "File123", pageId: "0:1" }, { fileKey: "File123" }), {
    kind: "select", nodeId: "10:20", pageId: "0:1", fileKey: "File123",
  });
});

test("Figlink file identity works when a real file key is unavailable", () => {
  assert.deepEqual(resolveNodeNavigation({ nodeId: "10:20", figlinkFileId: "fl_saved" }, { figlinkFileId: "fl_saved" }), {
    kind: "select", nodeId: "10:20", figlinkFileId: "fl_saved",
  });
});

test("different real keys never select a coincidentally matching node or Figlink id", () => {
  const result = resolveNodeNavigation({ nodeId: "10:20", fileKey: "Original123", figlinkFileId: "fl_same" }, { fileKey: "Current456", figlinkFileId: "fl_same" });
  assert.equal(result.kind, "external");
  if (result.kind !== "external") return;
  const url = new URL(result.url);
  assert.equal(url.origin, "https://www.figma.com");
  assert.equal(url.pathname, "/design/Original123/");
  assert.equal(url.searchParams.get("node-id"), "10-20");
});

test("saved FigJam nodes open a board URL when another file is active", () => {
  const result = resolveNodeNavigation({ nodeId: "12:34", fileKey: "Board123", editorType: "figjam" }, { fileKey: "Other456" });
  assert.deepEqual(result, { kind: "external", url: "https://www.figma.com/board/Board123/?node-id=12-34" });
});

test("a saved real key opens its original file when the current file has no comparable identity", () => {
  const result = resolveNodeNavigation({ nodeId: "I10:20;30:40", fileKey: "Original123" }, {});
  assert.equal(result.kind, "external");
  if (result.kind !== "external") return;
  assert.equal(new URL(result.url).searchParams.get("node-id"), "I10-20;30-40");
});

test("legacy nodes without file identity do not guess the current location", () => {
  const result = resolveNodeNavigation({ nodeId: "10:20" }, { fileKey: "Current123", figlinkFileId: "fl_current" });
  assert.equal(result.kind, "unavailable");
  if (result.kind !== "unavailable") return;
  assert.match(result.error, /no saved file location/);
});

test("different Figlink-only files show a recoverable error instead of fabricating a public URL", () => {
  const result = resolveNodeNavigation({ nodeId: "10:20", figlinkFileId: "fl_original" }, { figlinkFileId: "fl_current" });
  assert.equal(result.kind, "unavailable");
  if (result.kind !== "unavailable") return;
  assert.match(result.error, /Open the original file/);
});

test("invalid saved locations cannot create an external host or malformed plugin selection", () => {
  for (const target of [
    { nodeId: "", fileKey: "File123" },
    { nodeId: "10:20\n", fileKey: "File123" },
    { nodeId: "10:20", fileKey: "https://example.com" },
    { nodeId: "10:20", fileKey: "File123?redirect=example.com" },
  ]) assert.equal(resolveNodeNavigation(target, { fileKey: "File123" }).kind, "unavailable");
});
