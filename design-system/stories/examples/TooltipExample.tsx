// Made by the design-system import from src/stories/UiStatesPreview.tsx:87.
import { Tooltip, TooltipTrigger, TooltipPopup } from "@ds/ui/tooltip"
import { Button } from "@ds/ui/button"
export function TooltipExample() {
  return (
    <Tooltip><TooltipTrigger render={<Button variant="outline" />}>Hover or focus for help</TooltipTrigger><TooltipPopup>Local keyboard and pointer tooltip</TooltipPopup></Tooltip>
  )
}
