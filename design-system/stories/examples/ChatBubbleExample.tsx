import { ChatBubble } from "@/components/chat/chat-bubble"
export function ChatBubbleExample() {
  return (
    <div style={{ width: 360 }} className="flex flex-col gap-2">
      <div className="flex justify-start">
        <ChatBubble variant="muted" align="start">Keep the current setup flow.</ChatBubble>
      </div>
      <div className="flex justify-end">
        <ChatBubble variant="default" align="end">Preserve keyboard access.</ChatBubble>
      </div>
    </div>
  )
}
