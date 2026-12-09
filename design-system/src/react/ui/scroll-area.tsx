"use client";

import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import type React from "react";
import { cn } from "@ds/lib/utils";

export function ScrollArea({
  className,
  children,
  scrollFade = false,
  surface = "default",
  scrollbarGutter = false,
  hideScrollbars = false,
  fill = false,
  clampContentMinWidth = true,
  overscrollContain = false,
  ...props
}: ScrollAreaPrimitive.Root.Props & {
  scrollFade?: boolean;
  /** A borderless filled list that hugs short content and inherits a root max-height. */
  surface?: "default" | "filled";
  scrollbarGutter?: boolean;
  /** Keep scrolling and edge fades without visible native or custom scrollbars. */
  hideScrollbars?: boolean;
  fill?: boolean;
  clampContentMinWidth?: boolean;
  overscrollContain?: boolean;
}): React.ReactElement {
  return (
    <ScrollAreaPrimitive.Root
      className={cn(
        "relative min-h-0",
        surface === "filled"
          ? "w-full rounded-lg bg-[var(--ds-control-bg,var(--ds-bg-secondary))] text-foreground"
          : "size-full",
        // A mask would also fade the viewport's own outline. Keep keyboard
        // focus on the unmasked root, outside the actual scrolling content.
        scrollFade && "[&:has(>[data-slot=scroll-area-viewport]:focus-visible)]:outline-2 [&:has(>[data-slot=scroll-area-viewport]:focus-visible)]:outline-[var(--ds-focus)] [&:has(>[data-slot=scroll-area-viewport]:focus-visible)]:outline-offset-2",
        className,
      )}
      data-slot="scroll-area"
      data-surface={surface}
      {...props}
    >
      <ScrollAreaPrimitive.Viewport
        className={cn(
          "rounded-[inherit] outline-none",
          hideScrollbars && "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          surface === "filled" ? "h-auto max-h-[inherit]" : "h-full",
          !scrollFade && "focus-visible:outline-2 focus-visible:outline-[var(--ds-focus)] focus-visible:outline-offset-2",
          overscrollContain &&
            "data-has-overflow-y:overscroll-y-contain data-has-overflow-x:overscroll-x-contain",
          scrollFade &&
            "mask-t-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-y-start,0px)))] mask-b-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-y-end,0px)))] mask-l-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-x-start,0px)))] mask-r-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-x-end,0px)))] [--fade-size:var(--ds-scroll-fade-size,24px)]",
          scrollbarGutter && !hideScrollbars &&
            "data-has-overflow-y:pe-2.5 data-has-overflow-x:pb-2.5",
        )}
        data-slot="scroll-area-viewport"
      >
        <ScrollAreaPrimitive.Content
          className={cn(fill && "size-full", surface === "filled" && "p-1")}
          data-slot="scroll-area-content"
          style={clampContentMinWidth ? { minWidth: 0 } : undefined}
        >
          {children}
        </ScrollAreaPrimitive.Content>
      </ScrollAreaPrimitive.Viewport>
      {!hideScrollbars && <>
        <ScrollBar orientation="vertical" />
        <ScrollBar orientation="horizontal" />
        <ScrollAreaPrimitive.Corner data-slot="scroll-area-corner" />
      </>}
    </ScrollAreaPrimitive.Root>
  );
}

export function ScrollBar({
  className,
  orientation = "vertical",
  ...props
}: ScrollAreaPrimitive.Scrollbar.Props): React.ReactElement {
  return (
    <ScrollAreaPrimitive.Scrollbar
      className={cn(
        "m-1 flex opacity-0 transition-opacity delay-300 motion-reduce:transition-none motion-reduce:delay-0 data-[orientation=horizontal]:h-1.5 data-[orientation=vertical]:w-1.5 data-[orientation=horizontal]:flex-col data-hovering:opacity-100 data-scrolling:opacity-100 data-hovering:delay-0 data-scrolling:delay-0 data-hovering:duration-100 data-scrolling:duration-100",
        className,
      )}
      data-slot="scroll-area-scrollbar"
      orientation={orientation}
      {...props}
    >
      <ScrollAreaPrimitive.Thumb
        className="relative flex-1 rounded-full bg-[var(--ds-text-tertiary)]"
        data-slot="scroll-area-thumb"
      />
    </ScrollAreaPrimitive.Scrollbar>
  );
}

export { ScrollAreaPrimitive };
