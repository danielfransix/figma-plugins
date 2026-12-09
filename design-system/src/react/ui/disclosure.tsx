import type { ComponentProps } from "react";
import { ChevronDownIcon } from "@ds/ui/icons";
import { cn } from "@ds/lib/utils";

/** Native details behavior with one consistent label/chevron presentation. */
export function DisclosureSummary({ children, className, ...props }: ComponentProps<"summary">) {
  return (
    <summary {...props} className={cn("ds-disclosure-trigger rounded-sm text-muted-foreground hover:text-[var(--ds-text)] active:text-[var(--ds-text)]", className)} data-slot="disclosure-summary">
      <span className="min-w-0 truncate">{children}</span>
      <ChevronDownIcon className="ds-disclosure-icon" aria-hidden="true" />
    </summary>
  );
}
