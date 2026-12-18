"use strict";
// Puts a short tag into the prompt text where the user placed an inline chip, so
// "in this image" or "make this match that" can be tied to a specific attachment.
// The composer stores each chip's `inlineOffset` against `displayText` (the
// untrimmed composer text); the prompt text is that text trimmed.
const MAX_NAME = 80;
const KINDS = { image: "Image", node: "Layer", file: "File" };

function clean(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029"\[\]]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();
}

function describe(attachment, number) {
  const label = KINDS[attachment.kind];
  const name = clean(attachment.name) || (attachment.kind === "file" ? clean(String(attachment.path || "").split(/[\\/]/).pop()) : "");
  const details = [];
  if (attachment.kind === "node") {
    const type = clean(attachment.type || attachment.nodeType);
    const id = clean(attachment.id || attachment.nodeId);
    if (type) details.push(type);
    if (id) details.push(id);
  }
  return `[${label} ${number}${name ? ` "${name}"` : ""}${details.length ? ` (${details.join(", ")})` : ""}]`;
}

/**
 * Returns `text` with a tag at every inline attachment position. Returns `text`
 * unchanged when the layout is unknown, stale or does not match the text.
 */
function withAttachmentTags(text, displayText, attachments) {
  const body = typeof text === "string" ? text : "";
  if (typeof displayText !== "string" || displayText.trim() !== body || !Array.isArray(attachments)) return body;
  const lead = displayText.length - displayText.trimStart().length;
  const counts = {};
  const tags = [];
  attachments.forEach((attachment, order) => {
    if (!attachment || !KINDS[attachment.kind]) return;
    const number = counts[attachment.kind] = (counts[attachment.kind] || 0) + 1;
    if (!Number.isFinite(attachment.inlineOffset)) return;
    const position = Math.min(body.length, Math.max(0, Math.floor(attachment.inlineOffset) - lead));
    tags.push({ position, order, tag: describe(attachment, number) });
  });
  if (!tags.length) return body;
  tags.sort((a, b) => a.position - b.position || a.order - b.order);
  let out = "";
  let cursor = 0;
  for (let i = 0; i < tags.length;) {
    const position = tags[i].position;
    const group = [];
    while (i < tags.length && tags[i].position === position) group.push(tags[i++].tag);
    out += body.slice(cursor, position);
    cursor = position;
    if (out && !/\s$/.test(out)) out += " ";
    out += group.join(" ");
    if (cursor < body.length && !/^[\s.,;:!?)\]}]/.test(body[cursor])) out += " ";
  }
  out += body.slice(cursor);
  return `${out}\n\n(Bracketed tags such as ${tags[0].tag} mark where the user inserted that attachment inline in their message.)`;
}

module.exports = { withAttachmentTags };
