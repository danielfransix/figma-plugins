"use strict";
// Snapshot accepted attachments. A user's original file can change or disappear later.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENTS = 30;
const IMAGE_EXTENSIONS = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };

function readBoundedFile(file) {
  const fd = fs.openSync(file, "r");
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error("Attach a file smaller than 25 MB.");
    const chunks = [];
    let size = 0;
    while (true) {
      const chunk = Buffer.allocUnsafe(Math.min(65536, MAX_BYTES + 1 - size));
      const count = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (!count) break;
      size += count;
      if (size > MAX_BYTES) throw new Error("Attach a file smaller than 25 MB.");
      chunks.push(chunk.subarray(0, count));
    }
    return Buffer.concat(chunks, size);
  } finally { fs.closeSync(fd); }
}

function persistAttachments(attachments, { dataDir } = {}) {
  if (!Array.isArray(attachments)) return [];
  if (attachments.length > MAX_ATTACHMENTS) throw new Error("Attach no more than 30 items per message.");
  if (!dataDir) throw new Error("Conversation attachment storage is unavailable.");
  const root = path.resolve(dataDir, "attachments");
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const realRoot = fs.realpathSync(root);
  const relativeRoot = path.relative(fs.realpathSync(path.resolve(dataDir)), realRoot);
  if (relativeRoot === ".." || relativeRoot.startsWith(".." + path.sep) || path.isAbsolute(relativeRoot)) {
    throw new Error("Attachment storage must stay inside the local data directory.");
  }
  let totalBytes = 0;

  return attachments.map((raw) => {
    if (!raw || typeof raw !== "object") throw new Error("Invalid attachment.");
    const item = Object.assign({}, raw);
    if (item.kind !== "file" && item.kind !== "image") return item;
    let bytes;
    if (item.kind === "image" && typeof item.data === "string") {
      if (item.data.length > Math.ceil(MAX_BYTES * 4 / 3) + 4) throw new Error("Image exceeds the 25 MB attachment limit.");
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(item.data)) throw new Error("Invalid image data.");
      bytes = Buffer.from(item.data, "base64");
    } else {
      if (typeof item.path !== "string" || !path.isAbsolute(item.path)) throw new Error("An attachment needs an absolute local file path.");
      bytes = readBoundedFile(item.path);
    }
    totalBytes += bytes.length;
    if (bytes.length > MAX_BYTES || totalBytes > MAX_BYTES) throw new Error("Message attachments exceed 25 MB in total.");
    if (item.kind === "image" && !IMAGE_EXTENSIONS[item.mime]) throw new Error("Unsupported image format.");
    const hash = crypto.createHash("sha256").update(bytes).digest("hex");
    const ext = item.kind === "image" ? IMAGE_EXTENSIONS[item.mime] : path.extname(String(item.name || item.path || "")).replace(/[^.a-zA-Z0-9]/g, "").slice(0, 16);
    const target = path.join(realRoot, hash + ext);
    // Publish a complete artifact atomically; failed writes cannot poison its hash.
    const temporary = path.join(realRoot, ".pending-" + crypto.randomUUID());
    try {
      const fd = fs.openSync(temporary, "wx", 0o600);
      try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      try { fs.linkSync(temporary, target); }
      catch (error) {
        if (error.code !== "EEXIST") throw error;
        const stat = fs.lstatSync(target);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Attachment storage contains an unsafe entry.");
        const existing = readBoundedFile(target);
        if (crypto.createHash("sha256").update(existing).digest("hex") !== hash) throw new Error("Stored attachment is damaged. Restore it from a backup before sending.");
      }
    } finally {
      try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    item.path = target;
    item.artifactId = hash;
    item.size = bytes.length;
    if (item.kind === "file") item.name = String(item.name || path.basename(raw.path));
    delete item.data;
    return item;
  });
}

function validateAttachmentBatch(attachments) {
  const images = attachments.filter((item) => item?.kind === "image");
  let size = 0;
  if (images.length > MAX_ATTACHMENTS) {
    throw Object.assign(new Error("This handoff and message contain more than 30 images. Narrow the context or continue with the current agent; no images were silently removed."), { code: "CONTEXT_IMAGE_OVERFLOW" });
  }
  for (const image of images) {
    try {
      if (typeof image.path !== "string" || !path.isAbsolute(image.path)) throw new Error("No durable image path.");
      const stat = fs.lstatSync(image.path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("The image is not a regular file.");
      size += stat.size;
    } catch (error) {
      throw Object.assign(new Error("An original image is unavailable. Restore or reattach it before continuing. " + error.message), { code: "CONTEXT_IMAGE_UNAVAILABLE" });
    }
    if (size > MAX_BYTES) {
      throw Object.assign(new Error("This handoff and message exceed 25 MB of images. Narrow the context or continue with the current agent; no images were silently removed."), { code: "CONTEXT_IMAGE_OVERFLOW" });
    }
  }
  return attachments;
}

module.exports = { persistAttachments, validateAttachmentBatch, MAX_BYTES, MAX_ATTACHMENTS };
