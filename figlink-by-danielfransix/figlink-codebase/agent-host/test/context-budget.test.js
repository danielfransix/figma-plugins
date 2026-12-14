"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { prepareContextBudget, checkContextRequest, formatContextTurn } = require("../lib/context-budget");

const request = { text: "Continue the work", attachments: [], context: {} };
const chat = (overrides = {}) => ({ getContextBudgetCapabilities: async () => ({ contextWindowTokens: 200000, confidence: "reported", source: "native-test", existingContextKnown: true, hiddenOverheadTokens: 20000, ...overrides }) });
const prepare = (adapter = chat()) => prepareContextBudget({ chat: adapter, request, maxBytes: 1024 ** 3 });

test("handoff budget reserves output, native overhead and safety below the reported window", async () => {
  const budget = await prepare();
  assert.equal(budget.contextWindowTokens, 200000);
  assert.equal(budget.outputReserveTokens, 16384);
  assert.equal(budget.safetyReserveTokens, 10000);
  assert.equal(budget.availableInputTokens, 153616);
  assert.ok(budget.packetMaxBytes < budget.availableInputTokens);
});

test("separate input and byte limits both constrain a transfer", async () => {
  const adapter = chat({ maxInputTokens: 100000, requestMaxBytes: 50000 });
  const budget = await prepare(adapter);
  assert.equal(budget.availableInputTokens, 70000);
  assert.ok(budget.packetMaxBytes < 50000);
  const checked = await checkContextRequest({ chat: adapter, budget, request: { ...request, text: "a".repeat(55000) } });
  assert.equal(checked.fits, false);
});

test("unknown native limits block before dispatch instead of promising a guessed fit", async () => {
  await assert.rejects(prepare(chat({ confidence: "unknown" })), { code: "CONTEXT_LIMIT_UNKNOWN" });
});

test("a resumed session with unknown occupied context cannot receive an assumed fresh budget", async () => {
  await assert.rejects(prepareContextBudget({ chat: chat({ existingContextKnown: false }), request, nativeSessionId: "native-existing", maxBytes: 1024 ** 3 }), { code: "CONTEXT_SESSION_BUDGET_UNKNOWN" });
});

test("adapter measurements are used for the complete request and retain image uncertainty", async () => {
  const adapter = { ...chat(), measureContextRequest: async r => ({ inputTokens: Buffer.byteLength(r.text), requestBytes: Buffer.byteLength(r.text), source: "test-text-counter", confidence: "estimated", imageTokensUnknown: true, imageCount: 1 }) };
  const budget = await prepare(adapter);
  const checked = await checkContextRequest({ chat: adapter, budget, request });
  assert.equal(checked.measurement.inputTokens, Buffer.byteLength(request.text) + 16384);
  assert.equal(checked.report.imageTokensUnknown, true);
});

test("the actual turn formatter is shared by preflight and dispatch", () => {
  assert.equal(formatContextTurn("", "new task", null), "new task");
  assert.match(formatContextTurn("checkpoint", "new task", "Review the outcome"), /^Continuity notice: Review the outcome\n\ncheckpoint\n\nCurrent user message/);
});
