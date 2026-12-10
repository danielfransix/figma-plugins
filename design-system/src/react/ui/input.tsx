"use client";

import { Input as InputPrimitive } from "@base-ui/react/input";
import type * as React from "react";
import { cn } from "@ds/lib/utils";

export type InputProps = Omit<
  InputPrimitive.Props & React.RefAttributes<HTMLInputElement>,
  "size"
> & {
  size?: "sm" | "default" | "lg" | number;
  unstyled?: boolean;
  nativeInput?: boolean;
};

export function Input({
  className,
  size = "default",
  unstyled = false,
  nativeInput = false,
  style,
  ...props
}: InputProps): React.ReactElement {
  const inputClassName = cn(
    "h-8.5 w-full min-w-0 bg-transparent rounded-[inherit] px-[calc(--spacing(3)-1px)] text-[var(--ds-text)] leading-8.5 caret-[var(--ds-focus)] aria-invalid:caret-[var(--ds-danger)] aria-invalid:text-[var(--ds-danger)] outline-none ring-0 shadow-none disabled:cursor-not-allowed disabled:text-[var(--ds-text-secondary)] read-only:cursor-text placeholder:text-[var(--ds-text-secondary)] sm:h-7.5 sm:leading-7.5 autofill:[-webkit-text-fill-color:var(--foreground)]",
    size === "sm" &&
      "h-7.5 px-[calc(--spacing(2.5)-1px)] leading-7.5 sm:h-6.5 sm:leading-6.5",
    size === "lg" && "h-9.5 leading-9.5 sm:h-8.5 sm:leading-8.5",
    props.type === "search" &&
      "[&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none [&::-webkit-search-results-button]:appearance-none [&::-webkit-search-results-decoration]:appearance-none",
    props.type === "file" &&
      "text-muted-foreground file:me-3 file:bg-transparent file:font-medium file:text-[var(--ds-text)] file:text-sm",
  );

  return (
    <span
      className={
        cn(
          !unstyled &&
            "relative inline-flex w-full rounded-lg border border-transparent bg-[var(--ds-control-bg)] text-base shadow-none ring-0 transition-colors not-has-disabled:not-has-[[readonly]]:not-has-focus:not-has-[[aria-invalid=true]]:hover:border-[var(--ds-border-strong)] not-has-disabled:not-has-[[readonly]]:not-has-focus:has-[[aria-invalid=true]]:hover:bg-[var(--ds-control-danger-hover)] has-focus:border-[var(--ds-border-strong)] has-[[aria-invalid=true]]:bg-[var(--ds-control-danger)] has-[[aria-invalid=true]]:has-focus:bg-[var(--ds-control-danger)] has-disabled:cursor-not-allowed has-[[readonly]]:cursor-text sm:text-sm",
          className,
        ) || undefined
      }
      data-size={size}
      data-slot="input-control"
    >
      {nativeInput ? (
        <input
          className={inputClassName}
          data-slot="input"
          size={typeof size === "number" ? size : undefined}
          style={typeof style === "function" ? undefined : style}
          {...props}
        />
      ) : (
        <InputPrimitive
          className={inputClassName}
          data-slot="input"
          size={typeof size === "number" ? size : undefined}
          style={style}
          {...props}
        />
      )}
    </span>
  );
}

export { InputPrimitive };
