import type { ComposerValue } from "@ds/ui/composer";
import { reconcileAttachmentTokens } from "./attachmentTokens.ts";

export function reconcileSelectionTokens(value: ComposerValue, drafts: readonly { id: string; name: string }[], known: Set<string>, caret?: number | null) {
  return reconcileAttachmentTokens(value, drafts, known, { kind: "selection", caret });
}
