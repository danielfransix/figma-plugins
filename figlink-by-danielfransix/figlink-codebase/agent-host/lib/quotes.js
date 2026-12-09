"use strict";
// Formats `quote` attachments (text the user selected from the chat) as blockquotes for the prompt.
function formatQuotes(attachments) {
  const blocks = [];
  for (const a of attachments || []) {
    if (!a || a.kind !== "quote" || typeof a.text !== "string" || !a.text.trim()) continue;
    const who = a.speaker === "user" ? "You" : "the agent";
    blocks.push(`Quoting ${who}:\n` + a.text.trim().split(/\r?\n/).map((l) => (l ? "> " + l : ">")).join("\n"));
  }
  return blocks.join("\n\n");
}

/** Puts the quote blocks first, then the rest, separated by a blank line. */
function withQuotes(attachments, body) {
  return [formatQuotes(attachments), body].filter((s) => s && String(s).trim()).join("\n\n");
}

module.exports = { formatQuotes, withQuotes };
