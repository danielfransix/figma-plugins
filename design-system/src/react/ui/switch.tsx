"use client";

import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import type React from "react";
import { cn } from "@ds/lib/utils";

export function Switch({
  className,
  ...props
}: SwitchPrimitive.Root.Props): React.ReactElement {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "inline-flex h-[calc(var(--thumb-size)+2px)] w-[calc(var(--thumb-size)*2-2px)] shrink-0 items-center rounded-full bg-[var(--ds-choice-bg)] p-0.5 [--switch-thumb:var(--ds-switch-thumb)] data-checked:[--switch-thumb:var(--primary-foreground)] aria-invalid:[--switch-thumb:var(--destructive-foreground)] data-checked:aria-invalid:[--switch-thumb:var(--destructive-foreground)] shadow-none ring-0 outline-none not-disabled:not-data-disabled:not-data-readonly:not-aria-invalid:not-data-checked:hover:bg-[var(--ds-choice-hover)] not-disabled:not-data-disabled:not-data-readonly:not-aria-invalid:data-checked:hover:bg-[var(--ds-brand-hover)] not-disabled:not-data-disabled:not-data-readonly:aria-invalid:hover:bg-[var(--ds-control-danger-hover)]  [--thumb-size:--spacing(5)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:bg-[var(--ds-control-danger)] focus-visible:aria-invalid:outline-destructive data-disabled:cursor-not-allowed data-checked:bg-primary data-checked:aria-invalid:bg-[var(--ds-control-danger)] data-disabled:[--switch-thumb:var(--ds-text-secondary)] data-checked:data-disabled:[--switch-thumb:var(--ds-text-secondary)] data-disabled:aria-invalid:[--switch-thumb:var(--ds-danger)] data-checked:data-disabled:aria-invalid:[--switch-thumb:var(--ds-danger)] data-disabled:not-aria-invalid:data-checked:bg-[var(--ds-choice-bg)] sm:[--thumb-size:--spacing(4)]",
        className,
      )}
      data-slot="switch"
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "pointer-events-none block aspect-square h-full rounded-(--thumb-size) bg-[var(--switch-thumb)] transition-transform duration-150 motion-reduce:transition-none data-checked:translate-x-[calc(var(--thumb-size)-4px)] rtl:data-checked:-translate-x-[calc(var(--thumb-size)-4px)]",
        )}
        data-slot="switch-thumb"
      />
    </SwitchPrimitive.Root>
  );
}

export { SwitchPrimitive };
