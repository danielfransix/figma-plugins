"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { persistAttachments } = require("../lib/conversation-artifacts");
const { readAttachmentPreview } = require("../lib/attachment-preview");
const { createStore } = require("../lib/conversation-store");
const { createConversationService } = require("../lib/conversation-service");

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-attachment-preview-"));
  const dataDir = path.join(directory, "data");
  const store = createStore({ dataDir });
  const image = { kind: "image", name: "Reference.png", mime: "image/png", data: Buffer.from("original preview bytes").toString("base64"), inlineOffset: 4 };
  const [attachment] = persistAttachments([image], { dataDir });
  const conversation = store.createConversation({ id: "with-image", mode: "managed", folder: directory, agent: "fake", model: "fixture" });
  store.createConversation({ id: "without-image", mode: "managed", folder: directory, agent: "fake", model: "fixture" });
  store.append(conversation.id, "user.message", { messageId: "saved-message", text: "Look here", attachments: [attachment] });
  const service = createConversationService({ store, dataDir, getAdapter: () => null });
  let sequence = 0;
  t.after(() => {
    service.close(); store.close();
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("figlink-attachment-preview-"));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { attachment, image, directory, dataDir, store, service,
    async request(message) {
      const replies = [], reqId = "preview-" + ++sequence;
      await service.handle({ chatId: message.conversationId || conversation.id, conversationId: conversation.id, ...message, reqId }, value => replies.push(value));
      return replies.find(value => value.reqId === reqId);
    },
  };
}

test("saved image bytes are loaded only on request, with the original name and position retained", async t => {
  const f = fixture(t);
  const snapshot = await f.request({ type: "chat.snapshot" });
  const restored = snapshot.history.find(item => item.kind === "user").attachments[0];
  assert.equal(restored.name, f.image.name);
  assert.equal(restored.inlineOffset, f.image.inlineOffset);
  assert.equal(restored.data, undefined, "history remains a compact artifact reference");
  assert.equal(f.service.handles("chat.attachment_preview"), true);
  const preview = await f.request({ type: "chat.attachment_preview", artifactId: f.attachment.artifactId });
  assert.equal(preview.type, "chat.attachment_preview");
  assert.equal(preview.artifactId, f.attachment.artifactId);
  assert.equal(preview.mime, f.image.mime);
  assert.equal(preview.data, f.image.data);
  assert.equal(f.store.events("with-image").find(event => event.type === "user.message").payload.attachments[0].data, undefined, "preview bytes are never journaled");
});

test("a conversation cannot preview another conversation's artifact or a supplied file path", async t => {
  const f = fixture(t);
  const wrongConversation = await f.request({ type: "chat.attachment_preview", conversationId: "without-image", artifactId: f.attachment.artifactId });
  assert.equal(wrongConversation.code, "ATTACHMENT_PREVIEW_UNAVAILABLE");
  assert.equal(wrongConversation.data, undefined);
  const pathAttempt = await f.request({ type: "chat.attachment_preview", artifactId: f.attachment.path, path: f.attachment.path });
  assert.equal(pathAttempt.code, "ATTACHMENT_PREVIEW_UNAVAILABLE");
  assert.equal(pathAttempt.data, undefined);
});

test("missing or changed saved images return an unavailable preview", async t => {
  const f = fixture(t);
  fs.writeFileSync(f.attachment.path, "changed bytes");
  const changed = await f.request({ type: "chat.attachment_preview", artifactId: f.attachment.artifactId });
  assert.equal(changed.code, "ATTACHMENT_PREVIEW_UNAVAILABLE");
  assert.equal(changed.data, undefined);
  fs.unlinkSync(f.attachment.path);
  const missing = await f.request({ type: "chat.attachment_preview", artifactId: f.attachment.artifactId });
  assert.equal(missing.code, "ATTACHMENT_PREVIEW_UNAVAILABLE");
});

test("the reader derives the managed hash path and ignores an attachment's original path", async t => {
  const f = fixture(t);
  const outside = path.join(f.directory, "outside.png");
  fs.writeFileSync(outside, "unrelated private bytes");
  const preview = await readAttachmentPreview({ ...f.attachment, path: outside }, { dataDir: f.dataDir });
  assert.equal(preview.data, f.image.data);
  const invalid = { ...f.attachment, artifactId: "../outside" };
  await assert.rejects(readAttachmentPreview(invalid, { dataDir: f.dataDir }), { code: "ATTACHMENT_PREVIEW_UNAVAILABLE" });
});
