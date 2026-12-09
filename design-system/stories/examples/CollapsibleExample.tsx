// Made by the design-system import from src/stories/UiStatesPreview.tsx:89.
import { Collapsible, CollapsibleTrigger, CollapsiblePanel } from "@ds/ui/collapsible"
import { Button } from "@ds/ui/button"
export function CollapsibleExample() {
  return (
    <Collapsible><CollapsibleTrigger render={<Button variant="ghost" />}>Expand details</CollapsibleTrigger><CollapsiblePanel><p className="ds-hint">Collapsible content. Inspect the trigger while open and closed.</p></CollapsiblePanel></Collapsible>
  )
}
