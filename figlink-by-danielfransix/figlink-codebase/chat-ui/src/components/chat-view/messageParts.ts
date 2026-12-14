export type MessagePart = { kind: "text"; text: string } | { kind: "attachment"; index: number };

/** Split the original text without parsing, collapsing, or inventing whitespace. */
export function messageParts(text: string, offsets: readonly number[]): MessagePart[] {
  const slots = offsets.map((offset, index) => ({ index, offset: Number.isFinite(offset) ? Math.max(0, Math.min(text.length, Math.floor(offset))) : text.length }))
    .sort((a, b) => a.offset - b.offset || a.index - b.index);
  const parts: MessagePart[] = [];
  let cursor = 0;
  for (const slot of slots) {
    if (slot.offset > cursor) parts.push({ kind: "text", text: text.slice(cursor, slot.offset) });
    parts.push({ kind: "attachment", index: slot.index });
    cursor = slot.offset;
  }
  if (cursor < text.length) parts.push({ kind: "text", text: text.slice(cursor) });
  return parts;
}
