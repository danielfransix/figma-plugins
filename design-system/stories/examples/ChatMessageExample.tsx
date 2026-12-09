import { ChatMessage } from "@/components/chat/chat-message"
export function ChatMessageExample() {
  return (
    <div style={{ width: 380 }} className="flex flex-col gap-2">
      <ChatMessage side="incoming" author="FigLink Agent">
        I will use the shared theme tokens and compact controls.
      </ChatMessage>
      <ChatMessage side="outgoing">Make these settings feel native to Figma.</ChatMessage>
    </div>
  )
}
