type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number };

/** Use a visible text fragment, not a range union that can include tall blocks. */
export function quotePosition(rects: Iterable<Rect>, viewport: { width: number; height: number }) {
  const width = Math.min(104, Math.max(0, viewport.width - 8));
  const height = 28;
  const visible = Array.from(rects).filter(r => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < viewport.height && r.right > 0 && r.left < viewport.width);
  const anchor = visible.at(-1);
  if (!anchor) return null;
  const left = Math.max(4, Math.min(anchor.left + anchor.width / 2 - width / 2, viewport.width - width - 4));
  const below = anchor.bottom + 6;
  const top = below + height <= viewport.height - 4 ? below : Math.max(4, Math.min(anchor.top - height - 6, viewport.height - height - 4));
  return { left, top, width, height };
}
