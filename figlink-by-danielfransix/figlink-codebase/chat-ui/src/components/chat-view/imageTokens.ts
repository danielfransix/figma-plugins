import type { ComposerValue } from "@ds/ui/composer";
import { reconcileAttachmentTokens } from "./attachmentTokens.ts";

/** Existing image drafts keep their inline chips and trailing editing space. */
export function reconcileImageTokens(value: ComposerValue, drafts: readonly { id: string; name: string }[], known: Set<string>) {
  return reconcileAttachmentTokens(value, drafts, known, { kind: "image", trailingSpace: true });
}
