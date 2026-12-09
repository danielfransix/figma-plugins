"use client";

import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { cva, type VariantProps } from "class-variance-authority";
import type React from "react";
import { cn } from "@ds/lib/utils";

export const toggleVariants = cva(
  "relative inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg border-0 font-medium text-base text-[var(--ds-text)] outline-2 outline-transparent outline-offset-2 focus-visible:outline-[var(--ds-focus)] focus-visible:shadow-none pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 not-disabled:not-data-disabled:not-data-pressed:hover:text-foreground disabled:pointer-events-none disabled:text-[var(--ds-text-secondary)] data-disabled:pointer-events-none data-disabled:text-[var(--ds-text-secondary)] data-pressed:text-[var(--ds-text)] data-pressed:font-semibold sm:text-sm [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:-mx-0.5 [&_svg]:shrink-0",
  {
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      size: {
        default: "h-9 min-w-9 px-[calc(--spacing(2)-1px)] sm:h-8 sm:min-w-8",
        lg: "h-10 min-w-10 px-[calc(--spacing(2.5)-1px)] sm:h-9 sm:min-w-9",
        sm: "h-8 min-w-8 px-[calc(--spacing(1.5)-1px)] sm:h-7 sm:min-w-7",
      },
      variant: {
        default: "bg-transparent text-muted-foreground",
        outline:
          "bg-[var(--ds-control-bg)] not-disabled:not-data-disabled:not-data-pressed:hover:bg-[var(--ds-control-hover)] data-pressed:bg-[var(--ds-control-selected)] data-pressed:not-disabled:not-data-disabled:hover:bg-[var(--ds-selected-hover)]",
      },
    },
  },
);

export function Toggle({
  className,
  variant,
  size,
  ...props
}: TogglePrimitive.Props &
  VariantProps<typeof toggleVariants>): React.ReactElement {
  return (
    <TogglePrimitive
      className={cn(toggleVariants({ className, size, variant }))}
      data-slot="toggle"
      {...props}
    />
  );
}

export { TogglePrimitive };
