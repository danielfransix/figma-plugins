// Pure logic for the prompt cards. Erasable TypeScript only (runs under node --test).

export type QuestionOption = { label: string; description?: string };
export type PromptQuestion = { question: string; header?: string; options: QuestionOption[]; multiSelect?: boolean };

/** Draft answer for one question: chosen option labels plus optional custom text. */
export type Draft = { selected: string[]; other: string; otherOn: boolean };

export const emptyDraft = (): Draft => ({ selected: [], other: "", otherOn: false });

/** Final answer string for one question, or null when unanswered. */
export function answerFor(q: PromptQuestion, d: Draft | undefined): string | null {
  if (!d) return null;
  const custom = d.otherOn ? d.other.trim() : "";
  const picked = d.selected.filter((l) => q.options.some((o) => o.label === l));
  if (q.multiSelect) {
    const parts = [...picked, ...(custom ? [custom] : [])];
    return parts.length ? parts.join(", ") : null;
  }
  // Single select: "Other" wins when it is the active choice.
  if (d.otherOn) return custom || null;
  return picked[0] ?? null;
}

export function isComplete(questions: PromptQuestion[], drafts: Draft[]): boolean {
  return questions.length > 0 && questions.every((q, i) => answerFor(q, drafts[i]) !== null);
}

/** Answers keyed by exact question text, or null while incomplete. */
export function buildAnswers(questions: PromptQuestion[], drafts: Draft[]): Record<string, string> | null {
  if (!isComplete(questions, drafts)) return null;
  const out: Record<string, string> = {};
  questions.forEach((q, i) => {
    out[q.question] = answerFor(q, drafts[i]) as string;
  });
  return out;
}

export type Summary =
  | { kind: "command"; command: string }
  | { kind: "file"; path: string; preview?: string; previewLabel?: string }
  | { kind: "pairs"; pairs: { key: string; value: string }[] };

const str = (v: unknown): string => (typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v, null, 0) ?? String(v));

/** Short readable summary of a tool input. */
export function summarizeToolInput(tool: string, input: unknown): Summary {
  const o: Record<string, unknown> = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  if (tool === "Bash" && typeof o.command === "string") return { kind: "command", command: o.command };
  const path = o.file_path ?? o.path ?? o.notebook_path;
  if (typeof path === "string" && (tool === "Write" || tool === "Edit" || tool === "MultiEdit" || tool === "NotebookEdit")) {
    if (typeof o.content === "string") return { kind: "file", path, preview: o.content, previewLabel: "Content" };
    if (typeof o.new_string === "string") return { kind: "file", path, preview: o.new_string, previewLabel: "New text" };
    if (Array.isArray(o.edits)) return { kind: "file", path, preview: `${o.edits.length} edits`, previewLabel: "Changes" };
    return { kind: "file", path };
  }
  if (input !== null && typeof input === "object" && !Array.isArray(input)) {
    return { kind: "pairs", pairs: Object.entries(o).map(([key, value]) => ({ key, value: str(value) })) };
  }
  return { kind: "pairs", pairs: input === undefined || input === null ? [] : [{ key: "input", value: str(input) }] };
}

/** Truncate text to maxChars and maxLines. */
export function truncate(text: string, maxChars = 240, maxLines = 6): { text: string; truncated: boolean } {
  let t = text;
  let cut = false;
  const lines = t.split("\n");
  if (lines.length > maxLines) {
    t = lines.slice(0, maxLines).join("\n");
    cut = true;
  }
  if (t.length > maxChars) {
    t = t.slice(0, maxChars);
    cut = true;
  }
  return { text: t, truncated: cut };
}
