"use strict";
// Formats `quote` attachments (text the user selected from the chat) as blockquotes for the prompt.
// Where the excerpt came from. Both fields are optional (older clients omit them) and
// are sanitized because they come from the UI, not from the model.
function quoteSource(a) {
  const parts = [];
  if (Number.isSafeInteger(a.turn) && a.turn > 0) parts.push(a.speaker === "user" ? `your message ${a.turn}` : `its reply to your message ${a.turn}`);
  const id = typeof a.messageId === "string" ? a.messageId.replace(/[^\w:.-]/g, "").slice(0, 120) : "";
  if (id) parts.push(`message id ${id}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

function formatQuotes(attachments) {
  const blocks = [];
  for (const a of attachments || []) {
    if (!a || a.kind !== "quote" || typeof a.text !== "string" || !a.text.trim()) continue;
    const who = a.speaker === "user" ? "You" : "the agent";
    blocks.push(`Quoting ${who}${quoteSource(a)}:\n` + a.text.trim().split(/\r?\n/).map((l) => (l ? "> " + l : ">")).join("\n"));
  }
  return blocks.join("\n\n");
}

/** Puts the quote blocks first, then the rest, separated by a blank line. */
function withQuotes(attachments, body) {
  return [formatQuotes(attachments), body].filter((s) => s && String(s).trim()).join("\n\n");
}

module.exports = { formatQuotes, withQuotes };
