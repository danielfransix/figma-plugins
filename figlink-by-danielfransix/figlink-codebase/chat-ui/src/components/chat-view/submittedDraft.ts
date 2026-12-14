import type { ComposerValue } from "@ds/ui/composer";

/** Acceptance removes sent attachment drafts before the composer finishes its
 * await. Allow their tokens to disappear, but retain any newly added token or
 * edit, including attachments whose prompt text is empty. */
export function canClearSubmittedComposer(current: ComposerValue, submitted: ComposerValue): boolean {
  const currentAttachments = new Set<string>();
  for (const part of current) {
    if (part.type !== "text" && (part.kind === "image" || part.kind === "selection")) {
      currentAttachments.add(`${part.kind}:${part.id}`);
    }
  }
  const submittedRemaining = submitted.filter(part => part.type === "text" ||
    (part.kind !== "image" && part.kind !== "selection") || currentAttachments.has(`${part.kind}:${part.id}`));
  return signature(current) === signature(submittedRemaining);
}

function signature(value: ComposerValue): string {
  const parts: (string | (string | null)[])[] = [];
  for (const part of value) {
    if (part.type === "text") {
      if (!part.text) continue;
      const previous = parts.at(-1);
      if (typeof previous === "string") parts[parts.length - 1] = previous + part.text;
      else parts.push(part.text);
    } else {
      parts.push([part.type, part.id, part.label, part.trigger, part.kind ?? null, part.data ?? null, part.text ?? null]);
    }
  }
  return JSON.stringify(parts);
}
