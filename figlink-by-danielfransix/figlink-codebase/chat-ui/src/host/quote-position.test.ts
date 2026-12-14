import test from "node:test";
import assert from "node:assert/strict";
import { quotePosition } from "./quote-position.ts";
const rect = (top: number, bottom: number, left = 20, right = 580) => ({ top, bottom, left, right, width: right - left, height: bottom - top });
const viewport = { width: 600, height: 770 };
test("selection at the bottom anchors to its text, not a tall enclosing block", () => {
  const p = quotePosition([rect(70, 755), rect(665, 685), rect(690, 710), rect(735, 755)], viewport)!;
  assert.equal(p.top, 701);
});
test("uses space below selected text when available", () => {
  assert.equal(quotePosition([rect(300, 320)], viewport)?.top, 326);
});
test("ignores offscreen selection fragments and hides fully offscreen selections", () => {
  assert.equal(quotePosition([rect(100, 120), rect(800, 820)], viewport)?.top, 126);
  assert.equal(quotePosition([rect(-50, -20)], viewport), null);
});
test("clamps to narrow viewport edges", () => {
  const p = quotePosition([rect(20, 40, 0, 50)], { width: 90, height: 200 })!;
  assert.equal(p.left, 4);
  assert.equal(p.width, 82);
});
