"use client";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import type React from "react";
import { cn } from "@ds/lib/utils";

export function RadioGroup({
  className,
  ...props
}: RadioGroupPrimitive.Props): React.ReactElement {
  return (
    <RadioGroupPrimitive
      className={cn("flex flex-col gap-3", className)}
      data-slot="radio-group"
      {...props}
    />
  );
}

export function Radio({
  className,
  ...props
}: RadioPrimitive.Root.Props): React.ReactElement {
  return (
    <RadioPrimitive.Root
      className={cn(
        "relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border border-transparent bg-[var(--ds-choice-bg)] [--choice-foreground:var(--ds-onbrand)] aria-invalid:[--choice-foreground:var(--ds-danger)] shadow-none ring-0 outline-none not-disabled:not-data-disabled:not-data-readonly:not-aria-invalid:not-data-checked:hover:bg-[var(--ds-choice-hover)] not-disabled:not-data-disabled:not-data-readonly:not-aria-invalid:data-checked:hover:bg-[var(--ds-brand-hover)] not-disabled:not-data-disabled:not-data-readonly:aria-invalid:hover:bg-[var(--ds-control-danger-hover)]  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-checked:bg-primary aria-invalid:bg-[var(--ds-control-danger)] data-checked:aria-invalid:bg-[var(--ds-control-danger)] focus-visible:aria-invalid:outline-destructive data-disabled:cursor-not-allowed data-disabled:[--choice-foreground:var(--ds-text-secondary)] data-disabled:aria-invalid:[--choice-foreground:var(--ds-danger)] data-disabled:not-aria-invalid:data-checked:bg-[var(--ds-choice-bg)] sm:size-4",
        className,
      )}
      data-slot="radio"
      {...props}
    >
      <RadioPrimitive.Indicator
        className="absolute -inset-px flex size-4.5 items-center justify-center rounded-full before:size-2 before:rounded-full before:bg-[var(--choice-foreground)] data-unchecked:hidden sm:size-4 sm:before:size-1.5"
        data-slot="radio-indicator"
      />
    </RadioPrimitive.Root>
  );
}

export { RadioGroupPrimitive, RadioPrimitive, Radio as RadioGroupItem };
