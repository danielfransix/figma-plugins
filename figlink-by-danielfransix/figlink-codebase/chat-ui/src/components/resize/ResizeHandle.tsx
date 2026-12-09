import { useEffect, useRef } from "react";
import type { KeyboardEvent, PointerEvent, ReactElement } from "react";
import { chatActions } from "@/host/useStore.ts";

/**
 * Bottom-right grip that resizes the plugin window. Drag deltas come from screen coordinates, so the window
 * growing under the pointer does not feed back into the measurement. Updates are coalesced to animation frames.
 */
export function ResizeHandle(): ReactElement {
  const drag = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const frame = useRef(0);
  const pending = useRef<{ w: number; h: number } | null>(null);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const flush = () => {
    frame.current = 0;
    const p = pending.current;
    pending.current = null;
    if (p) chatActions().resizeWindow(p.w, p.h);
  };

  const onDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.screenX, y: e.screenY, w: window.innerWidth, h: window.innerHeight };
  };
  const onMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    pending.current = { w: d.w + (e.screenX - d.x), h: d.h + (e.screenY - d.y) };
    if (!frame.current) frame.current = requestAnimationFrame(flush);
  };
  const onUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (frame.current) {
      cancelAnimationFrame(frame.current);
      flush();
    }
  };

  const onKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 64 : 16;
    const offsets: Record<string, readonly [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0],
      ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    const delta = offsets[event.key];
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    chatActions().resizeWindow(window.innerWidth + delta[0], window.innerHeight + delta[1]);
  };

  return (
    <button
      type="button"
      aria-label="Resize window"
      aria-description="Drag to resize, or use the arrow keys. Hold Shift for larger steps."
      title="Drag to resize, or use arrow keys. Shift uses larger steps."
      className="absolute right-1 bottom-1 z-50 flex size-4 cursor-nwse-resize touch-none items-center justify-center border-0 bg-transparent p-0 text-muted-foreground/60 enabled:hover:text-foreground"
      onKeyDown={onKey}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onLostPointerCapture={onUp}
    >
      <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round">
        <path d="M11 4 4 11M11 8 8 11" />
      </svg>
    </button>
  );
}
