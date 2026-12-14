"use client";

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@ds/lib/utils";
import { Spinner } from "@ds/ui/spinner";

export const buttonVariants = cva(
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg border-0 py-0 text-center font-medium text-base/none outline-2 outline-transparent outline-offset-2 focus-visible:outline-[var(--ds-focus)] focus-visible:shadow-none pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 disabled:pointer-events-none disabled:opacity-100 disabled:text-[var(--ds-text-secondary)] data-disabled:pointer-events-none data-disabled:opacity-100 data-disabled:text-[var(--ds-text-secondary)] aria-disabled:pointer-events-none aria-disabled:opacity-100 aria-disabled:text-[var(--ds-text-secondary)] data-loading:select-none data-loading:text-transparent! sm:text-sm/none [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:-mx-0.5 [&_svg]:shrink-0",
  {
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      size: {
        default: "h-9 px-[calc(--spacing(3)-1px)] sm:h-8",
        icon: "size-9 sm:size-8 [&_svg]:mx-0",
        "icon-lg": "size-10 sm:size-9 [&_svg]:mx-0",
        "icon-sm": "size-8 sm:size-7 [&_svg]:mx-0",
        "icon-xl":
          "[&_svg]:mx-0 size-11 sm:size-10 [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-4.5",
        "icon-xs":
          "[&_svg]:mx-0 size-7 rounded-md before:rounded-[calc(var(--radius-md)-1px)] sm:size-6 not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-4 sm:not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-10 px-[calc(--spacing(3.5)-1px)] sm:h-9",
        sm: "h-8 gap-1.5 px-[calc(--spacing(2.5)-1px)] sm:h-7",
        xl: "h-11 px-[calc(--spacing(4)-1px)] text-lg/none sm:h-10 sm:text-base/none [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-4.5",
        xs: "h-7 gap-1 rounded-md px-[calc(--spacing(2)-1px)] text-sm/none before:rounded-[calc(var(--radius-md)-1px)] sm:h-6 sm:text-xs/none [&_svg:not([class*='size-'])]:size-4 sm:[&_svg:not([class*='size-'])]:size-3.5",
      },
      variant: {
        default:
          "bg-[var(--ds-accent)] text-[var(--ds-on-accent)] disabled:bg-[var(--ds-control-bg)] data-disabled:bg-[var(--ds-control-bg)] aria-disabled:bg-[var(--ds-control-bg)] not-disabled:not-data-disabled:not-aria-disabled:hover:bg-[var(--ds-accent-hover)] not-disabled:not-data-disabled:not-aria-disabled:active:bg-[var(--ds-accent-pressed)] not-disabled:not-data-disabled:not-aria-disabled:data-pressed:bg-[var(--ds-accent-pressed)] *:data-[slot=button-loading-indicator]:text-[var(--ds-text-secondary)]",
        destructive:
          "bg-destructive text-[var(--figma-color-text-ondanger,#fff)] disabled:bg-[var(--ds-control-bg)] data-disabled:bg-[var(--ds-control-bg)] aria-disabled:bg-[var(--ds-control-bg)] not-disabled:not-data-disabled:not-aria-disabled:hover:bg-[var(--figma-color-bg-danger-hover,var(--destructive))] not-disabled:not-data-disabled:not-aria-disabled:active:bg-[var(--figma-color-bg-danger-pressed,var(--destructive))] not-disabled:not-data-disabled:not-aria-disabled:data-pressed:bg-[var(--figma-color-bg-danger-pressed,var(--destructive))] *:data-[slot=button-loading-indicator]:text-[var(--ds-text-secondary)]",
        "destructive-outline":
          "bg-[var(--ds-control-danger)] text-destructive-foreground not-disabled:not-data-disabled:not-aria-disabled:hover:bg-[var(--ds-control-danger-hover)] not-disabled:not-data-disabled:not-aria-disabled:active:bg-[var(--ds-control-danger-hover)] not-disabled:not-data-disabled:not-aria-disabled:data-pressed:bg-[var(--ds-control-danger-hover)] *:data-[slot=button-loading-indicator]:text-[var(--ds-text-secondary)]",
        ghost:
          "text-muted-foreground not-disabled:not-data-disabled:not-aria-disabled:hover:text-foreground not-disabled:not-data-disabled:not-aria-disabled:active:text-foreground not-disabled:not-data-disabled:not-aria-disabled:data-pressed:text-foreground not-disabled:not-data-disabled:not-aria-disabled:data-pressed:font-semibold *:data-[slot=button-loading-indicator]:text-[var(--ds-text-secondary)]",
        link:
          "text-foreground not-disabled:not-data-disabled:not-aria-disabled:hover:text-muted-foreground not-disabled:not-data-disabled:not-aria-disabled:active:text-muted-foreground not-disabled:not-data-disabled:not-aria-disabled:data-pressed:text-muted-foreground *:data-[slot=button-loading-indicator]:text-[var(--ds-text-secondary)]",
        outline:
          "bg-[var(--ds-control-bg)] text-foreground not-disabled:not-data-disabled:not-aria-disabled:hover:bg-[var(--ds-control-hover)] data-pressed:not-disabled:not-data-disabled:not-aria-disabled:hover:bg-[var(--ds-selected-hover)] not-disabled:not-data-disabled:not-aria-disabled:active:bg-[var(--ds-control-selected)] not-disabled:not-data-disabled:not-aria-disabled:data-pressed:bg-[var(--ds-control-selected)] *:data-[slot=button-loading-indicator]:text-[var(--ds-text-secondary)]",
        secondary:
          "bg-[var(--ds-control-bg)] text-foreground not-disabled:not-data-disabled:not-aria-disabled:hover:bg-[var(--ds-control-hover)] data-pressed:not-disabled:not-data-disabled:not-aria-disabled:hover:bg-[var(--ds-selected-hover)] not-disabled:not-data-disabled:not-aria-disabled:active:bg-[var(--ds-control-selected)] not-disabled:not-data-disabled:not-aria-disabled:data-pressed:bg-[var(--ds-control-selected)] *:data-[slot=button-loading-indicator]:text-[var(--ds-text-secondary)]",
      },
    },
  },
);

export interface ButtonProps extends useRender.ComponentProps<"button"> {
  variant?: VariantProps<typeof buttonVariants>["variant"];
  size?: VariantProps<typeof buttonVariants>["size"];
  loading?: boolean;
}

export function Button({
  className,
  variant,
  size,
  render,
  children,
  loading = false,
  disabled: disabledProp,
  ...props
}: ButtonProps): React.ReactElement {
  const isDisabled: boolean = Boolean(loading || disabledProp);
  const typeValue: React.ButtonHTMLAttributes<HTMLButtonElement>["type"] =
    render ? undefined : "button";

  const defaultProps = {
    children: (
      <>
        {children}
        {loading && (
          <Spinner
            className="pointer-events-none absolute"
            data-slot="button-loading-indicator"
          />
        )}
      </>
    ),
    className: cn(buttonVariants({ className, size, variant })),
    "aria-disabled": isDisabled || undefined,
    "aria-busy": loading || undefined,
    "data-disabled": isDisabled ? "" : undefined,
    "data-loading": loading ? "" : undefined,
    "data-slot": "button",
    disabled: isDisabled,
    type: typeValue,
  };

  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(defaultProps, props),
    render,
  });
}
