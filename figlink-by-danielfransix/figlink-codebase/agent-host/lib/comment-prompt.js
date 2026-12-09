"use strict";
// Turns `comment` attachments into prompt text (shared by the Claude and Codex adapters).

const clean = (s) => String(s == null ? "" : s).replace(/\r\n?/g, "\n").trim();
const indent = (s, pad) => clean(s).split("\n").join("\n" + pad);

function describeComment(c) {
  const author = clean(c.author && typeof c.author === "object" ? c.author.handle : c.author) || "unknown";
  const head = `Figma comment by ${author} (${c.resolved ? "resolved" : "open"})${c.nodeId ? ` on node ${c.nodeId}` : ""}: "${clean(c.message)}"`;
  const replies = (Array.isArray(c.replies) ? c.replies : []).map((r) => {
    const who = clean(r && r.author && typeof r.author === "object" ? r.author.handle : r && r.author) || "unknown";
    return `  Reply by ${who}: "${indent(r && r.message, "    ")}"`;
  });
  return [head.replace(/\n/g, "\n  ")].concat(replies).join("\n");
}

/** "" when there are no comment attachments, else the blocks joined by a blank line. */
function formatCommentBlocks(attachments) {
  return (attachments || [])
    .filter((a) => a && a.kind === "comment" && a.message != null)
    .map(describeComment)
    .join("\n\n");
}

module.exports = { formatCommentBlocks, describeComment };
