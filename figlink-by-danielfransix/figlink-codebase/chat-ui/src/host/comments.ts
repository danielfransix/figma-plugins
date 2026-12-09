import type { CommentAttachment, CommentThread } from "./protocol.ts";

/** Accepts a figma.com file URL (design, file, board, slides, make) or a bare key; returns the file key or null. */
export function parseFileKey(input: string): string | null {
  const s = input.trim();
  const m = s.match(/figma\.com\/(?:design|file|board|slides|make|proto)\/([A-Za-z0-9]{10,})/i);
  if (m) return m[1];
  return /^[A-Za-z0-9]{10,}$/.test(s) ? s : null;
}

export const authorName = (a: { handle?: string } | string | undefined): string =>
  (typeof a === "string" ? a : a?.handle) || "Unknown";

export function threadToAttachment(t: CommentThread, fileKey: string): CommentAttachment {
  return {
    kind: "comment",
    id: t.id,
    fileKey,
    author: authorName(t.author),
    message: t.message,
    resolved: !!t.resolvedAt,
    ...(t.nodeId ? { nodeId: t.nodeId } : {}),
    replies: t.replies.map((r) => ({ author: authorName(r.author), message: r.message })),
  };
}

/** Open threads first (newest first), resolved ones after. */
export function sortThreads(threads: CommentThread[]): CommentThread[] {
  const time = (t: CommentThread) => Date.parse(t.createdAt || "") || 0;
  return [...threads].sort((a, b) => Number(!!a.resolvedAt) - Number(!!b.resolvedAt) || time(b) - time(a));
}

export function filterThreads(threads: CommentThread[], query: string): CommentThread[] {
  const q = query.trim().toLowerCase();
  if (!q) return threads;
  return threads.filter((t) =>
    [t.message, authorName(t.author), ...t.replies.map((r) => r.message + " " + authorName(r.author))].join(" ").toLowerCase().includes(q),
  );
}

export const shortText = (s: string, n = 40): string => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
};
