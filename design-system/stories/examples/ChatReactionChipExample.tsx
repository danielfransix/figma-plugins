import { ChatReactionChip } from "@/components/chat/chat-reaction-chip"
export function ChatReactionChipExample() {
  return (
    <div className="flex gap-1.5">
      <ChatReactionChip emoji="👍" count={3} selected label="3 reactions, 👍" onClick={() => undefined} />
      <ChatReactionChip emoji="🎉" count={1} selected={false} label="1 reaction, 🎉" onClick={() => undefined} />
      <ChatReactionChip emoji="👀" count={2} selected={false} label="2 reactions, 👀" onClick={() => undefined} />
    </div>
  )
}
