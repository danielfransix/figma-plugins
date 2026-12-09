import { QuotesIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { chatActions } from "@/host/useStore.ts";
import { quoteFromRange } from "@/host/quote.ts";
import type { RangeLike, Speaker } from "@/host/quote.ts";

type Pending = { speaker: Speaker; text: string; left: number; top: number };
const W = 104;
const H = 28;
const GAP = 6;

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
      const r = range.getBoundingClientRect();
      if (!r.width && !r.height) return setP(null);
      const vw = document.documentElement.clientWidth;
      const left = Math.min(Math.max(4, r.left + r.width / 2 - W / 2), vw - W - 4);
      const above = r.top - H - GAP;
      const top = above >= 4 ? above : Math.min(r.bottom + GAP, window.innerHeight - H - 4);
      setP({ ...q, left, top });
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
  return (
    <button
      type="button"
      // mousedown would clear the selection before click; keep it until we read it
      onMouseDown={(e) => {
        e.preventDefault();
        chatActions().addQuote(p.speaker, p.text);
        window.getSelection()?.removeAllRanges();
        setP(null);
      }}
      style={{ position: "fixed", left: p.left, top: p.top, width: W, height: H }}
      className="z-50 flex cursor-pointer items-center justify-center gap-x-1 gap-y-[var(--ds-vspace-1)] rounded-md bg-[var(--ds-overlay-bg)] text-[var(--ds-overlay-text)] text-xs shadow-sm hover:bg-[var(--ds-overlay-hover)] active:bg-[var(--ds-selected-hover)]"
    >
      <QuotesIcon className="size-3.5" weight="fill" />
      Add to chat
    </button>
  );
}
