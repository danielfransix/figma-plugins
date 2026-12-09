// Made by the design-system import from src/stories/UiStatesPreview.tsx:86.
import { Menu, MenuTrigger, MenuPopup, MenuItem, MenuSeparator } from "@ds/ui/menu"
import { Button } from "@ds/ui/button"
export function MenuExample() {
  return (
    <Menu><MenuTrigger render={<Button variant="outline" />}>Open menu</MenuTrigger><MenuPopup><MenuItem>New session</MenuItem><MenuItem disabled>Unavailable action</MenuItem><MenuSeparator /><MenuItem variant="destructive">Remove example</MenuItem></MenuPopup></Menu>
  )
}
