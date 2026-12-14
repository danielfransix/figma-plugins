import { QuotesIcon } from "@ds/ui/icons";
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import { quotePosition } from "@/host/quote-position.ts";
import { chatActions } from "@/host/useStore.ts";
import { quoteFromRange } from "@/host/quote.ts";
import type { RangeLike, Speaker } from "@/host/quote.ts";

type Pending = { speaker: Speaker; text: string; messageId?: string; left: number; top: number; width: number; height: number };

/** Floating "Add to chat" button shown near a text selection inside a message bubble. Mount once. */
export function QuoteButton(): ReactElement | null {
  const [p, setP] = useState<Pending | null>(null);
  const frame = useRef(0);

  useEffect(() => {
    const update = () => {
      frame.current = 0;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return setP(null);
      const range = sel.getRangeAt(0);
      const q = quoteFromRange(range as unknown as RangeLike);
      if (!q) return setP(null);
      const position = quotePosition(range.getClientRects(), {
        width: document.documentElement.clientWidth,
        height: window.innerHeight,
      });
      setP(position ? { ...q, ...position } : null);
    };
    const schedule = () => { if (!frame.current) frame.current = requestAnimationFrame(update); };
    const hide = () => setP(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") hide(); };
    document.addEventListener("selectionchange", schedule);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("selectionchange", schedule);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      document.removeEventListener("keydown", onKey);
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, []);

  if (!p) return null;
  return createPortal(
    <button
      type="button"
      // mousedown would clear the selection before click; keep it until we read it
      onMouseDown={(e) => {
        e.preventDefault();
        chatActions().addQuote(p.speaker, p.text, p.messageId);
        window.getSelection()?.removeAllRanges();
        setP(null);
      }}
      style={{ position: "fixed", left: p.left, top: p.top, width: p.width, height: p.height }}
      className="z-50 flex cursor-pointer items-center justify-center gap-x-1 gap-y-[var(--ds-vspace-1)] rounded-md bg-[var(--ds-overlay-bg)] text-[var(--ds-overlay-text)] text-xs shadow-sm hover:bg-[var(--ds-overlay-hover)] active:bg-[var(--ds-selected-hover)]"
    >
      <QuotesIcon className="size-3.5" weight="fill" />
      Add to chat
    </button>,
    document.body,
  );
}
