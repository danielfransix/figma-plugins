// Made by the design-system import from src/stories/UiStatesPreview.tsx:66.
import { Tabs, TabsList, TabsTab, TabsPanel } from "@ds/ui/tabs"
export function TabsExample() {
  return (
    <Tabs defaultValue="status"><TabsList aria-label="Example tabs"><TabsTab value="status">Status</TabsTab><TabsTab value="chat">Chat</TabsTab><TabsTab value="unavailable" disabled>Unavailable</TabsTab></TabsList><TabsPanel value="status">Status content</TabsPanel><TabsPanel value="chat">Chat content</TabsPanel></Tabs>
  )
}
