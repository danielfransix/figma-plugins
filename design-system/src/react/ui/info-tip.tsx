"use client";

import type { ReactNode } from "react";
import { InfoIcon } from "@ds/ui/icons";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@ds/ui/tooltip";

/** An info glyph that shows secondary help text on hover and focus. Put it beside a label instead of writing
 * the explanation out under the field. Errors that block the user stay visible as text. */
export function InfoTip({ children, label = "More info" }: { children: ReactNode; label?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<button type="button" aria-label={label} className="inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-full bg-transparent text-muted-foreground outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-[var(--ds-focus)]" />}
      >
        <InfoIcon className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup className="max-w-64">{children}</TooltipPopup>
    </Tooltip>
  );
}
