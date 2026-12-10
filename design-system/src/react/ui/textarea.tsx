"use client";

import { Field as FieldPrimitive } from "@base-ui/react/field";
import { mergeProps } from "@base-ui/react/merge-props";
import type * as React from "react";
import { cn } from "@ds/lib/utils";

export type TextareaProps = React.ComponentPropsWithoutRef<"textarea"> &
  React.RefAttributes<HTMLTextAreaElement> & {
    size?: "sm" | "default" | "lg" | number;
    unstyled?: boolean;
  };

export function Textarea({
  className,
  size = "default",
  unstyled = false,
  ref,
  ...props
}: TextareaProps): React.ReactElement {
  return (
    <span
      className={
        cn(
          !unstyled &&
            "relative inline-grid w-full rounded-lg border border-transparent bg-[var(--ds-control-bg)] text-base shadow-none ring-0 transition-colors not-has-disabled:not-has-[[readonly]]:not-has-focus:not-has-[[aria-invalid=true]]:hover:border-[var(--ds-border-strong)] not-has-disabled:not-has-[[readonly]]:not-has-focus:has-[[aria-invalid=true]]:hover:bg-[var(--ds-control-danger-hover)] has-focus:border-[var(--ds-border-strong)] has-[[aria-invalid=true]]:bg-[var(--ds-control-danger)] has-[[aria-invalid=true]]:has-focus:bg-[var(--ds-control-danger)] has-disabled:cursor-not-allowed has-[[readonly]]:cursor-text sm:text-sm",
          className,
        ) || undefined
      }
      data-size={size}
      data-slot="textarea-control"
    >
      <FieldPrimitive.Control
        ref={ref}
        value={props.value}
        defaultValue={props.defaultValue}
        disabled={props.disabled}
        id={props.id}
        name={props.name}
        render={(defaultProps: React.ComponentProps<"textarea">) => (
          <textarea
            className={cn(
              "field-sizing-content min-h-17.5 w-full rounded-[inherit] px-[calc(--spacing(3)-1px)] py-[calc(--spacing(1.5)-1px)] border-0 bg-transparent text-[var(--ds-text)] caret-[var(--ds-focus)] aria-invalid:caret-[var(--ds-danger)] aria-invalid:text-[var(--ds-danger)] outline-none ring-0 shadow-none disabled:cursor-not-allowed disabled:text-[var(--ds-text-secondary)] read-only:cursor-text placeholder:text-[var(--ds-text-secondary)] max-sm:min-h-20.5",
              size === "sm" &&
                "min-h-16.5 px-[calc(--spacing(2.5)-1px)] py-[calc(--spacing(1)-1px)] max-sm:min-h-19.5",
              size === "lg" &&
                "min-h-18.5 py-[calc(--spacing(2)-1px)] max-sm:min-h-21.5",
            )}
            data-slot="textarea"
            {...mergeProps(defaultProps, props)}
          />
        )}
      />
    </span>
  );
}

export { FieldPrimitive };
