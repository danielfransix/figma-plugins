import type { ComposerTokenPart, ComposerValue } from "@ds/ui/composer";

/** Reconcile identity-only inline attachments. Drafts remain the source of payload data. */
export function reconcileAttachmentTokens(value: ComposerValue, drafts: readonly { id: string; name: string }[], known: Set<string>, options: { kind: string; caret?: number | null; trailingSpace?: boolean }): { value: ComposerValue; remove: string[] } {
  const ids = new Set(drafts.map(d => d.id));
  const isSelection = (part: ComposerValue[number]): part is ComposerTokenPart => part.type !== "text" && part.kind === options.kind;
  const present = new Set(value.filter(isSelection).map(part => part.id));
  const added: ComposerTokenPart[] = [];
  const remove: string[] = [];
  for (const draft of drafts) {
    if (!known.has(draft.id)) {
      known.add(draft.id);
      if (!present.has(draft.id)) added.push({ type: "mention", id: draft.id, label: draft.name, trigger: "", kind: options.kind, text: "" });
    } else if (!present.has(draft.id)) remove.push(draft.id);
  }
  let next: ComposerValue = value;
  if (value.some(part => isSelection(part) && !ids.has(part.id))) next = value.filter(part => !isSelection(part) || ids.has(part.id));
  if (added.length) {
    const inserted: ComposerValue[number][] = options.trailingSpace ? [...added, { type: "text", text: " " }] : added;
    const result: ComposerValue[number][] = [];
    let remaining = options.caret == null ? Infinity : Math.max(0, options.caret);
    let placed = false;
    for (const part of next) {
      if (!placed && part.type === "text" && remaining < part.text.length) {
        if (remaining) result.push({ type: "text", text: part.text.slice(0, remaining) });
        result.push(...inserted);
        if (remaining < part.text.length) result.push({ type: "text", text: part.text.slice(remaining) });
        placed = true;
      } else {
        result.push(part);
        if (part.type === "text") remaining -= part.text.length;
      }
    }
    if (!placed) result.push(...inserted);
    // An editable trailing text node keeps the caret and placeholder correct
    // when the last item is a zero-text attachment chip. It is trimmed on send.
    if (result.at(-1)?.type !== "text") result.push({ type: "text", text: " " });
    next = result;
  }
  for (const id of [...known]) if (!ids.has(id)) known.delete(id);
  return { value: next, remove };
}
