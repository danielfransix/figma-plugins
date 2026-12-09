import { test } from "node:test";
import assert from "node:assert/strict";
import { PERMISSION_ITEMS, effortLabel, filterModels, modelLabel, permissionLabel, triggerLabel } from "./modelMenu.ts";

const models = [
  { id: "sonnet", label: "Sonnet 5.5", efforts: ["low", "medium", "high", "xhigh", "max"] },
  { id: "haiku", label: "Haiku 4.5" },
];

test("triggerLabel shows model and a reasoning level the model offers", () => {
  assert.equal(triggerLabel(models, "sonnet", "medium"), "Sonnet 5.5 · Medium");
  assert.equal(triggerLabel(models, "sonnet", ""), "Sonnet 5.5");
  assert.equal(triggerLabel(models, "haiku", "high"), "Haiku 4.5");
  assert.equal(triggerLabel([], "opus", ""), "Opus");
  assert.equal(triggerLabel([], "claude-opus-4-5", ""), "claude-opus-4-5");
  assert.equal(modelLabel(models, ""), "Model");
});

test("labels", () => {
  assert.equal(effortLabel("xhigh"), "Extra high");
  assert.equal(effortLabel(""), "Default");
  assert.equal(effortLabel("weird"), "Weird");
  assert.equal(permissionLabel("manual"), "Ask first");
  assert.equal(permissionLabel("bypassPermissions"), "Full access");
  assert.deepEqual(PERMISSION_ITEMS.map((p) => p.value), ["manual", "acceptEdits", "auto", "bypassPermissions", "plan"]);
});

test("filterModels matches id or label", () => {
  assert.deepEqual(filterModels(models, "  SON ").map((m) => m.id), ["sonnet"]);
  assert.deepEqual(filterModels(models, "4.5").map((m) => m.id), ["haiku"]);
  assert.equal(filterModels(models, "").length, 2);
  assert.equal(filterModels(models, "zzz").length, 0);
});
