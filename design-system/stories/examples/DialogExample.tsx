// Made by the design-system import from src/stories/UiStatesPreview.tsx:85.
import { Dialog, DialogTrigger, DialogPopup, DialogHeader, DialogTitle, DialogDescription } from "@ds/ui/dialog"
import { Button } from "@ds/ui/button"
export function DialogExample() {
  return (
    <Dialog><DialogTrigger render={<Button variant="outline" />}>Open dialog</DialogTrigger><DialogPopup bottomStickOnMobile={false}><DialogHeader><DialogTitle>Example dialog</DialogTitle><DialogDescription>Inspect its focus boundary and close button. No product action runs.</DialogDescription></DialogHeader></DialogPopup></Dialog>
  )
}
