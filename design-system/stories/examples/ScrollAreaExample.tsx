// Made by the design-system import from src/stories/UiStatesPreview.tsx:100.
import { ScrollArea } from "@ds/ui/scroll-area"
export function ScrollAreaExample() {
  return (
    <ScrollArea className="h-24"><div className="flex flex-col gap-2">{Array.from({ length: 8 }, (_, index) => <p key={index} className="m-0">Scrollable log entry {index + 1}</p>)}</div></ScrollArea>
  )
}
