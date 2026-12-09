// Made by the design-system import from src/stories/UiStatesPreview.tsx:57.
import { Toolbar, ToolbarGroup, ToolbarButton } from "@ds/ui/toolbar"
import { Button } from "@ds/ui/button"
export function ToolbarExample() {
  return (
    <Toolbar aria-label="Example actions"><ToolbarGroup><ToolbarButton render={<Button variant="ghost" />}>Copy</ToolbarButton><ToolbarButton render={<Button variant="ghost" />}>Edit</ToolbarButton><ToolbarButton disabled render={<Button variant="ghost" />}>Unavailable</ToolbarButton></ToolbarGroup></Toolbar>
  )
}
