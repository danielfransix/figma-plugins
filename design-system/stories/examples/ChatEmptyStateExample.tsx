// Made by the design-system import from src/components/chat-view/MessageList.tsx:61.
import { ChatEmptyState } from "@/components/chat/chat-states"
import { MessageSquareIcon } from "@ds/ui/icons"
export function ChatEmptyStateExample() {
  return (
    <ChatEmptyState
      icon={<MessageSquareIcon weight="regular" />}
      title="Start a conversation"
    />
  )
}
