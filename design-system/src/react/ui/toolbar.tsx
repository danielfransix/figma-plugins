"use client";

import { Toolbar as ToolbarPrimitive } from "@base-ui/react/toolbar";
import type React from "react";
import { cn } from "@ds/lib/utils";

export function Toolbar({
  className,
  ...props
}: ToolbarPrimitive.Root.Props): React.ReactElement {
  return (
    <ToolbarPrimitive.Root
      className={cn(
        "relative flex gap-2 rounded-xl border-0 bg-[var(--ds-control-bg)] p-1 text-foreground",
        className,
      )}
      data-slot="toolbar"
      {...props}
    />
  );
}

export function ToolbarButton({
  className,
  ...props
}: ToolbarPrimitive.Button.Props): React.ReactElement {
  return (
    <ToolbarPrimitive.Button
      className={cn(
        "rounded-md border-0 text-muted-foreground outline-2 outline-transparent outline-offset-2 focus-visible:outline-[var(--ds-focus)] disabled:pointer-events-none disabled:opacity-100 disabled:text-[var(--ds-text-secondary)] data-disabled:pointer-events-none data-disabled:opacity-100 data-disabled:text-[var(--ds-text-secondary)] aria-disabled:pointer-events-none aria-disabled:opacity-100 aria-disabled:text-[var(--ds-text-secondary)] not-disabled:not-data-disabled:not-aria-disabled:hover:text-foreground not-disabled:not-data-disabled:not-aria-disabled:active:text-foreground data-pressed:not-disabled:not-data-disabled:not-aria-disabled:text-foreground data-pressed:font-semibold",
        className,
      )}
      data-slot="toolbar-button"
      {...props}
    />
  );
}

export function ToolbarLink({
  className,
  ...props
}: ToolbarPrimitive.Link.Props): React.ReactElement {
  return (
    <ToolbarPrimitive.Link
      className={cn(
        "rounded-sm border-0 text-foreground underline-offset-4 outline-2 outline-transparent outline-offset-2 focus-visible:outline-[var(--ds-focus)] not-data-disabled:not-aria-disabled:hover:text-muted-foreground data-disabled:pointer-events-none data-disabled:opacity-100 data-disabled:text-[var(--ds-text-secondary)] aria-disabled:pointer-events-none aria-disabled:opacity-100 aria-disabled:text-[var(--ds-text-secondary)]",
        className,
      )}
      data-slot="toolbar-link"
      {...props}
    />
  );
}

export function ToolbarInput({
  className,
  ...props
}: ToolbarPrimitive.Input.Props): React.ReactElement {
  return (
    <ToolbarPrimitive.Input
      className={cn(
        "h-8 min-w-0 rounded-md border-0 bg-[var(--ds-control-bg)] px-2 text-foreground caret-[var(--ds-brand)] outline-none shadow-none placeholder:text-muted-foreground not-disabled:not-read-only:hover:bg-[var(--ds-control-hover)] focus:bg-[var(--ds-control-selected)] focus:not-disabled:not-read-only:hover:bg-[var(--ds-selected-hover)] aria-invalid:bg-[var(--ds-control-danger)] aria-invalid:not-disabled:not-read-only:hover:bg-[var(--ds-control-danger-hover)] aria-invalid:text-destructive-foreground aria-invalid:caret-[var(--ds-danger)] disabled:cursor-default disabled:opacity-100 disabled:text-[var(--ds-text-secondary)] read-only:caret-transparent read-only:focus:bg-[var(--ds-control-bg)]",
        className,
      )}
      data-slot="toolbar-input"
      {...props}
    />
  );
}

export function ToolbarGroup({
  className,
  ...props
}: ToolbarPrimitive.Group.Props): React.ReactElement {
  return (
    <ToolbarPrimitive.Group
      className={cn("flex items-center gap-1", className)}
      data-slot="toolbar-group"
      {...props}
    />
  );
}

export function ToolbarSeparator({
  className,
  ...props
}: ToolbarPrimitive.Separator.Props): React.ReactElement {
  return (
    <ToolbarPrimitive.Separator
      className={cn(
        "shrink-0 bg-border data-[orientation=horizontal]:my-0.5 data-[orientation=vertical]:my-1.5 data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-px data-[orientation=vertical]:not-[[class^='h-']]:not-[[class*='_h-']]:self-stretch",
        className,
      )}
      data-slot="toolbar-separator"
      {...props}
    />
  );
}

export { ToolbarPrimitive };
