import { ChatMessageBubble } from "@/components/chat/chat-message-bubble"
export function ChatMessageBubbleExample() {
  return (
    <div style={{ width: 360 }} className="flex flex-col gap-2">
      <div className="flex justify-start">
        <ChatMessageBubble side="incoming">Check light and dark themes.</ChatMessageBubble>
      </div>
      <div className="flex justify-end">
        <ChatMessageBubble side="outgoing">Looks good, ship it.</ChatMessageBubble>
      </div>
    </div>
  )
}
