"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { buildCheckpoint } = require("../lib/context-checkpoint");

const sourceArtifact = { path: path.resolve("complete-evidence.jsonl"), sha256: "a".repeat(64), bytes: 2_000_000 };
const metadata = { conversationId: "chat-1", bindingId: "binding-2", receivingAgent: "codex", receivingModel: "model-1", through: 50 };
const user = (sequence, text) => ({ type: "user.message", sequence, eventId: `event-${sequence}`, text });
const make = overrides => buildCheckpoint({ sourceArtifact, metadata, maxBytes: 8192, ...overrides });
const hasCode = code => error => error.code === code;

test("bounded checkpoint preserves newest exact correction and reports archived omissions", () => {
  const users = Array.from({ length: 12 }, (_, index) => user(index + 1, `Instruction ${index}: ` + "é".repeat(1000)));
  const packet = make({ userRecords: users, totalUserCount: 200 });
  assert.ok(Buffer.byteLength(packet.text, "utf8") <= 8192);
  assert.equal(packet.compacted, true);
  assert.equal(packet.checkpoint.kind, "extractive");
  assert.ok(packet.checkpoint.includedUserSequences.includes(12));
  assert.ok(packet.text.includes(JSON.stringify(users.at(-1).text)));
  assert.equal(packet.checkpoint.omittedUserCount, 200 - packet.checkpoint.includedUserSequences.length);
  assert.match(packet.text, /not a generated semantic summary/);
  assert.match(packet.text, /Do not load the whole archive into one context window/);
  assert.match(packet.text, /"omittedUserRecords":/);
  assert.ok(packet.text.includes(sourceArtifact.path.replaceAll("\\", "\\\\")));
  assert.ok(packet.text.includes(sourceArtifact.sha256));
});

test("intentional repeated instructions retain separate source identities", () => {
  const packet = make({ userRecords: [user(1, "Keep the master component."), user(2, "Keep the master component.")] });
  assert.deepEqual(packet.checkpoint.includedUserSequences, [1, 2]);
  assert.equal(packet.checkpoint.omittedUserCount, 0);
  assert.match(packet.text, /"eventId":"event-1"/);
  assert.match(packet.text, /"eventId":"event-2"/);
});

test("structured answers and interrupted lifecycle remain source evidence", () => {
  const answer = { type: "question.respond", sequence: 4, eventId: "answer-4", response: { answer: "Keep all instances." }, originalQuestion: { sequence: 3, payload: { questions: ["Update master or instances?"] } } };
  const lifecycle = { type: "turn.unknown", sequence: 5, eventId: "turn-5", payload: { message: "The host stopped with unfinished work." } };
  const packet = make({ userRecords: [user(1, "Update the design system."), answer], recentRecords: [lifecycle] });
  assert.match(packet.text, /Update master or instances/);
  assert.match(packet.text, /Keep all instances/);
  assert.deepEqual(packet.checkpoint.includedRecentSequences, [5]);
  assert.match(packet.text, /"type":"turn.unknown"/);
  assert.match(packet.text, /Historical approvals apply only to their original operations/);
});

test("newest instruction is never clipped when it cannot fit", () => {
  assert.throws(() => make({ userRecords: [user(1, "x".repeat(20_000))] }), hasCode("CONTEXT_CHECKPOINT_TOO_SMALL"));
  assert.throws(() => make({ maxBytes: 1024 }), hasCode("CONTEXT_CHECKPOINT_TOO_SMALL"));
});

test("source archive and sequence boundary are required", () => {
  assert.throws(() => make({ sourceArtifact: { ...sourceArtifact, path: "relative.jsonl" } }), hasCode("CONTEXT_INVALID_ARGUMENT"));
  assert.throws(() => make({ sourceArtifact: { ...sourceArtifact, sha256: "changed" } }), hasCode("CONTEXT_INVALID_ARGUMENT"));
  assert.throws(() => make({ userRecords: [user(51, "Outside archive")] }), hasCode("CONTEXT_INVALID_CURSOR"));
  assert.throws(() => make({ userRecords: [user(1, "One record")], totalUserCount: 0 }), hasCode("CONTEXT_INVALID_ARGUMENT"));
  assert.throws(() => make({ userRecords: [], totalUserCount: 1 }), hasCode("CONTEXT_HISTORY_INVALID"));
});

test("recent lifecycle and public progress have priority over older instructions", () => {
  const users = Array.from({ length: 10 }, (_, index) => user(index + 1, `Instruction ${index}: ` + "x".repeat(1800)));
  const lifecycle = { type: "turn.unknown", sequence: 30, eventId: "unknown-30", payload: { message: "Unfinished tool outcome." } };
  const progress = { type: "agent.evidence", sequence: 31, eventId: "progress-31", payload: { type: "text", text: "The migration still needs review." } };
  const packet = make({ userRecords: users, recentRecords: [lifecycle, progress] });
  assert.ok(packet.checkpoint.includedRecentSequences.includes(30));
  assert.ok(packet.checkpoint.includedRecentSequences.includes(31));
  assert.ok(packet.checkpoint.omittedUserCount > 0);
});

test("newest lifecycle reference survives an omitted oversized lifecycle payload", () => {
  const completed = { type: "turn.completed", sequence: 3, eventId: "completed-3", payload: { messageId: "prior" } };
  const packet = make({
    userRecords: [user(1, "Continue carefully.")], recentRecords: [completed],
    latestLifecycleSource: { type: "turn.unknown", sequence: 40, eventId: "unknown-40" },
  });
  const coverage = packet.text.split("\n").filter(line => line.startsWith("{")).map(JSON.parse).find(record => record.method === "extractive");
  assert.deepEqual(coverage.latestLifecycleSource, { eventId: "unknown-40", fullRecordIncluded: false, sequence: 40, type: "turn.unknown" });
  assert.throws(() => make({ latestLifecycleSource: { type: "turn.unknown", sequence: 51, eventId: "outside" } }), hasCode("CONTEXT_INVALID_CURSOR"));
  assert.throws(() => make({ recentRecords: [completed], latestLifecycleSource: { type: "turn.unknown", sequence: 2, eventId: "stale" } }), hasCode("CONTEXT_INVALID_CURSOR"));
});

test("private reasoning is excluded from optional source candidates", () => {
  const packet = make({ recentRecords: [{ type: "agent.evidence", sequence: 3, eventId: "reasoning-3", payload: { type: "thinking", text: "private content" } }] });
  assert.doesNotMatch(packet.text, /private content/);
  assert.deepEqual(packet.checkpoint.includedRecentSequences, []);
});
