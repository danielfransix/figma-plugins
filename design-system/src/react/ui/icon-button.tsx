"use client";

import type { ReactNode } from "react";
import { Button, type ButtonProps } from "@ds/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@ds/ui/tooltip";

export interface IconButtonProps extends Omit<ButtonProps, "children" | "aria-label"> {
  /** Accessible name. Also the tooltip text unless `tooltip` is given. */
  label: string;
  tooltip?: ReactNode;
  children: ReactNode;
}

/** An icon-only button whose label shows in a tooltip on hover and focus. Use it instead of a text button
 * for secondary, compact actions with a well-known glyph; keep text on primary or destructive decisions. */
export function IconButton({ label, tooltip, size = "icon-sm", variant = "ghost", children, ...props }: IconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button type="button" size={size} variant={variant} aria-label={label} {...props} />}>
        {children}
      </TooltipTrigger>
      <TooltipPopup>{tooltip ?? label}</TooltipPopup>
    </Tooltip>
  );
}
