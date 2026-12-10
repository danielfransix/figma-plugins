import type { ReactNode } from "react";
import { InfoIcon } from "@ds/ui/icons";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@ds/ui/tooltip";

export function InfoLabel({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span tabIndex={0} />}
        className="group inline-flex w-fit min-w-0 max-w-full cursor-help items-center gap-x-1 rounded-sm"
      >
        {label}
        <InfoIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground group-hover:text-foreground" />
      </TooltipTrigger>
      <TooltipPopup className="max-w-64">{children}</TooltipPopup>
    </Tooltip>
  );
}
