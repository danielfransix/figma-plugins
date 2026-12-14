import test from "node:test";
import assert from "node:assert/strict";
import { imagePreviewError } from "./image-preview.ts";

test("preview recovery distinguishes an old host from a disconnected host", () => {
  assert.match(imagePreviewError(new Error("Unknown message type: chat.attachment_preview")), /Restart the Figlink host/);
  assert.match(imagePreviewError(new Error("Reconnect to preview this attachment.")), /Reconnect to the Figlink host/);
  assert.match(imagePreviewError(new Error("Request timed out: chat.attachment_preview")), /did not respond/);
});

test("preview recovery distinguishes invalid image references and missing files", () => {
  assert.match(imagePreviewError(new Error("This image is not attached to this conversation.")), /Reopen this chat/);
  assert.match(imagePreviewError(new Error("This image preview is unavailable. The saved original may be missing or changed.")), /missing or changed/);
  assert.equal(imagePreviewError(new Error("unexpected internal detail")), "The image could not be loaded. Try again.");
});
