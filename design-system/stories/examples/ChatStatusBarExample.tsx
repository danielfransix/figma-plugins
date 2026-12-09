import { ChatStatusBar } from "@/components/chat/chat-states"
import { Button } from "@ds/ui/button"
export function ChatStatusBarExample() {
  return (
    <div style={{ width: 380 }}>
      <ChatStatusBar
        title="Connection lost"
        description="Start the local agent host to continue."
        action={<Button size="xs" variant="outline">Reconnect</Button>}
      />
    </div>
  )
}
