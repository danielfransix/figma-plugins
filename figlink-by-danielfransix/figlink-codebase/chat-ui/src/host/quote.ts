// Pure helpers for "quote from the chat": selected text inside a message bubble becomes a draft chip.
export type Speaker = "user" | "agent";
export const MAX_QUOTE_CHARS = 4000;
export const BUBBLE_ATTR = "data-message-role";
export const MESSAGE_ID_ATTR = "data-message-id";

export type NodeLike = {
  parentNode?: NodeLike | null;
  tagName?: string;
  childNodes?: { length: number };
  getAttribute?: (name: string) => string | null;
};
export type RangeLike = {
  startContainer: NodeLike;
  endContainer: NodeLike;
  cloneRange(): RangeLike;
  setEnd(node: NodeLike, offset: number): void;
  toString(): string;
};

const BLOCKED_TAGS = new Set(["BUTTON", "INPUT", "TEXTAREA", "SELECT"]);

/** Trims, normalizes newlines, collapses runs of spaces and blank lines, caps the length. */
export function normalizeQuote(text: string): string {
  const t = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return t.length > MAX_QUOTE_CHARS ? t.slice(0, MAX_QUOTE_CHARS).trimEnd() : t;
}

/** Adds a quote unless the same speaker, text and source message is already in the list. */
export function mergeQuote<T extends { speaker: Speaker; text: string; messageId?: string }>(list: T[], q: T): T[] {
  return list.some((x) => x.speaker === q.speaker && x.text === q.text && x.messageId === q.messageId) ? list : [...list, q];
}

export function quoteLabel(speaker: Speaker, text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return `Quote from ${speaker === "user" ? "You" : "Agent"}: ${flat.length > 40 ? flat.slice(0, 40) + "…" : flat}`;
}

export function chipLabel(count: number): string {
  return `${count} ${count === 1 ? "selection" : "selections"}`;
}

/** Walks up from a node to the message bubble; null if there is none or a button/input is in between. */
export function findBubble(node: NodeLike | null | undefined): { el: NodeLike; speaker: Speaker; messageId?: string } | null {
  for (let n = node ?? null; n; n = n.parentNode ?? null) {
    if (n.tagName && BLOCKED_TAGS.has(n.tagName.toUpperCase())) return null;
    const role = n.getAttribute?.(BUBBLE_ATTR);
    if (role === "user" || role === "assistant") {
      const messageId = n.getAttribute?.(MESSAGE_ID_ATTR);
      return { el: n, speaker: role === "user" ? "user" : "agent", ...(messageId ? { messageId } : {}) };
    }
  }
  return null;
}

/** The quote for a selection range: uses the bubble where it starts and clamps the end to that bubble. */
export function quoteFromRange(range: RangeLike | null | undefined): { speaker: Speaker; text: string; messageId?: string } | null {
  if (!range) return null;
  const start = findBubble(range.startContainer);
  if (!start) return null;
  let r = range;
  const end = findBubble(range.endContainer);
  if (!end || end.el !== start.el) {
    r = range.cloneRange();
    r.setEnd(start.el, start.el.childNodes?.length ?? 0);
  }
  const text = normalizeQuote(r.toString());
  return text ? { speaker: start.speaker, text, ...(start.messageId ? { messageId: start.messageId } : {}) } : null;
}
