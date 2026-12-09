// Made by the design-system import from src/stories/UiStatesPreview.tsx:84.
import { Popover, PopoverTrigger, PopoverPopup, PopoverTitle, PopoverDescription } from "@ds/ui/popover"
import { Button } from "@ds/ui/button"
import { Input } from "@ds/ui/input"
export function PopoverExample() {
  return (
    <Popover><PopoverTrigger render={<Button variant="outline" />}>Open popover</PopoverTrigger><PopoverPopup><div className="flex flex-col gap-3"><PopoverTitle>Session options</PopoverTitle><PopoverDescription>This is local example content.</PopoverDescription><Input aria-label="Popover example field" placeholder="Session name" /><Button>Save locally</Button></div></PopoverPopup></Popover>
  )
}
