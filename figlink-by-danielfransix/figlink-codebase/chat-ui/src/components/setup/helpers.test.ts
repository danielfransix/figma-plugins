import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanFolderInput, formatRelativeDate, shortFolder, shortId, summarizeSelection } from "./helpers.ts";

test("cleanFolderInput trims quotes and spaces", () => {
  assert.equal(cleanFolderInput('  "C:\a b\c"  '), "C:\a b\c");
  assert.equal(cleanFolderInput("'/Users/me/x'"), "/Users/me/x");
  assert.equal(cleanFolderInput("/plain"), "/plain");
  assert.equal(cleanFolderInput('"'), '"');
  assert.equal(cleanFolderInput(""), "");
});

test("formatRelativeDate", () => {
  const now = 1_000_000_000_000;
  assert.equal(formatRelativeDate(now - 10_000, now), "just now");
  assert.equal(formatRelativeDate(now - 5 * 60_000, now), "5 min ago");
  assert.equal(formatRelativeDate(now - 3 * 3_600_000, now), "3 h ago");
  assert.equal(formatRelativeDate(now - 30 * 3_600_000, now), "yesterday");
  assert.equal(formatRelativeDate(now - 4 * 86_400_000, now), "4 days ago");
  assert.match(formatRelativeDate(now - 40 * 86_400_000, now), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(formatRelativeDate(0, now), "");
});

test("shortId, summarizeSelection, shortFolder", () => {
  assert.equal(shortId("abcdef123456"), "abcdef12");
  assert.equal(summarizeSelection([]), "Nothing selected");
  assert.equal(summarizeSelection(["A", "B"]), "2 selected: A, B");
  assert.equal(summarizeSelection(["A", "B", "C", "D", "E"]), "5 selected: A, B, C +2 more");
  assert.equal(shortFolder("C:\\Users\\me\\proj"), ".../me/proj");
  assert.equal(shortFolder("/a"), "/a");
});
