import { ChatDeliveryIndicator } from "@/components/chat/chat-delivery-indicator"
export function ChatDeliveryIndicatorExample() {
  return (
    <div className="flex items-center gap-3">
      <ChatDeliveryIndicator status="sending" label="Sending" />
      <ChatDeliveryIndicator status="sent" label="Sent" />
      <ChatDeliveryIndicator status="delivered" label="Delivered" />
      <ChatDeliveryIndicator status="read" label="Read" />
      <ChatDeliveryIndicator status="failed" label="Failed to send" />
    </div>
  )
}
