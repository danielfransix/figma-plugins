"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { MAX_BYTES } = require("./conversation-artifacts");

const IMAGE_EXTENSIONS = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
const unavailable = () => Object.assign(new Error("This image preview is unavailable. The saved original may be missing or changed."), { code: "ATTACHMENT_PREVIEW_UNAVAILABLE" });

/** Read a verified saved image, never an arbitrary path supplied by the UI. */
async function readAttachmentPreview(attachment, { dataDir } = {}) {
  if (!dataDir || attachment?.kind !== "image" || !/^[a-f0-9]{64}$/.test(attachment.artifactId || "") || !IMAGE_EXTENSIONS[attachment.mime]) throw unavailable();
  let file;
  try {
    const dataRoot = await fs.promises.realpath(dataDir);
    const root = await fs.promises.realpath(path.join(dataRoot, "attachments"));
    const relative = path.relative(dataRoot, root);
    if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw unavailable();
    const target = path.join(root, attachment.artifactId + IMAGE_EXTENSIONS[attachment.mime]);
    const stat = await fs.promises.lstat(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES) throw unavailable();
    file = await fs.promises.open(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = await file.stat();
    if (!opened.isFile() || opened.size > MAX_BYTES) throw unavailable();
    const chunks = [];
    let size = 0;
    while (true) {
      const chunk = Buffer.allocUnsafe(Math.min(65536, MAX_BYTES + 1 - size));
      const { bytesRead } = await file.read(chunk, 0, chunk.length, null);
      if (!bytesRead) break;
      size += bytesRead;
      if (size > MAX_BYTES) throw unavailable();
      chunks.push(chunk.subarray(0, bytesRead));
    }
    const bytes = Buffer.concat(chunks, size);
    if (crypto.createHash("sha256").update(bytes).digest("hex") !== attachment.artifactId) throw unavailable();
    return { mime: attachment.mime, data: bytes.toString("base64") };
  } catch {
    throw unavailable();
  } finally {
    await file?.close();
  }
}

module.exports = { readAttachmentPreview };
