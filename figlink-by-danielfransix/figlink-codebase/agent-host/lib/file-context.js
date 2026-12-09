"use strict";
// Tells the agent which Figma file the user is chatting from. All fields are untrusted text.
const MAX = 200;

function clean(v) {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX).trim();
}

function formatFileContext(context) {
  if (!context || typeof context !== "object") return "";
  const fileName = clean(context.fileName);
  const fileKey = clean(context.fileKey);
  const figlinkFileId = clean(context.figlinkFileId);
  const page = clean(context.page);
  if (!fileName && !fileKey && !figlinkFileId) return "";
  const kind = context.editorType === "figjam" ? "FigJam file" : context.editorType === "figma" ? "Design file" : "";
  const lines = ["[Figma context \u2014 the user is chatting from inside this file; \"this file\", \"here\", \"the file\" always mean it]"];
  lines.push(`File: ${fileName ? `"${fileName}"` : "(unnamed)"}${kind ? ` (${kind})` : ""}`);
  if (page) lines.push(`Current page: "${page}"`);
  const n = Number(context.selectionCount);
  if (Number.isFinite(n) && n > 0) lines.push(`Selected layers: ${Math.min(Math.floor(n), 1e6)}`);
  if (fileKey) lines.push(`Figma file key: ${fileKey}   (use for REST calls such as comments)`);
  else lines.push("Figma file key: unknown. Comments and other REST calls need it: ask the user to paste the file's figma.com link once, do not guess and do not use the Figlink file id.");
  if (figlinkFileId) lines.push(`Figlink file id: ${figlinkFileId}  (Figlink tool/CLI targeting only; NOT a Figma file key, never use it with the REST API)`);
  lines.push("Chat replies render Markdown. Use headings, bold, lists, links and fenced code when useful for hierarchy or emphasis; ordinary prose is fine. Do not wrap the entire reply in a code block unless the user asks for literal source.");
  return lines.join("\n");
}

// Puts the context block before everything else in a turn's text.
function withFileContext(context, body) {
  const block = formatFileContext(context);
  return block ? (body ? `${block}\n\n${body}` : block) : body;
}

module.exports = { formatFileContext, withFileContext };
