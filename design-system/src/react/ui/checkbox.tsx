"use client";

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import type React from "react";
import { cn } from "@ds/lib/utils";

export function Checkbox({
  className,
  ...props
}: CheckboxPrimitive.Root.Props): React.ReactElement {
  return (
    <CheckboxPrimitive.Root
      className={cn(
        "relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-[.25rem] border border-transparent bg-[var(--ds-choice-bg)] [--choice-foreground:var(--ds-onbrand)] aria-invalid:[--choice-foreground:var(--ds-danger)] shadow-none ring-0 outline-none not-disabled:not-data-disabled:not-data-readonly:not-aria-invalid:not-data-checked:not-data-indeterminate:hover:bg-[var(--ds-choice-hover)] not-disabled:not-data-disabled:not-data-readonly:not-aria-invalid:data-checked:hover:bg-[var(--ds-brand-hover)] not-disabled:not-data-disabled:not-data-readonly:not-aria-invalid:data-indeterminate:hover:bg-[var(--ds-brand-hover)] not-disabled:not-data-disabled:not-data-readonly:aria-invalid:hover:bg-[var(--ds-control-danger-hover)]  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-checked:bg-primary data-indeterminate:bg-primary aria-invalid:bg-[var(--ds-control-danger)] data-checked:aria-invalid:bg-[var(--ds-control-danger)] data-indeterminate:aria-invalid:bg-[var(--ds-control-danger)] focus-visible:aria-invalid:outline-destructive data-disabled:cursor-not-allowed data-disabled:[--choice-foreground:var(--ds-text-secondary)] data-disabled:aria-invalid:[--choice-foreground:var(--ds-danger)] data-disabled:not-aria-invalid:data-checked:bg-[var(--ds-choice-bg)] data-disabled:not-aria-invalid:data-indeterminate:bg-[var(--ds-choice-bg)] sm:size-4",
        className,
      )}
      data-slot="checkbox"
      {...props}
    >
      <CheckboxPrimitive.Indicator
        className="absolute -inset-px flex items-center justify-center rounded-[.25rem] text-[var(--choice-foreground)] data-unchecked:hidden"
        data-slot="checkbox-indicator"
        render={(
          props: React.ComponentProps<"span">,
          state: CheckboxPrimitive.Indicator.State,
        ) => (
          <span {...props}>
            {state.indeterminate ? (
              <svg
                aria-hidden="true"
                className="size-3.5 sm:size-3"
                fill="none"
                height="24"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="3"
                viewBox="0 0 24 24"
                width="24"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path d="M5.252 12h13.496" />
              </svg>
            ) : (
              <svg
                aria-hidden="true"
                className="size-3.5 sm:size-3"
                fill="none"
                height="24"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="3"
                viewBox="0 0 24 24"
                width="24"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path d="M5.252 12.7 10.2 18.63 18.748 5.37" />
              </svg>
            )}
          </span>
        )}
      />
    </CheckboxPrimitive.Root>
  );
}

export { CheckboxPrimitive };
