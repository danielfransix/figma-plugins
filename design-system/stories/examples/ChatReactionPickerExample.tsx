import { ChatReactionPicker } from "@/components/chat/chat-reaction-picker"
const options = [
  { emoji: "👍", label: "Thumbs up" },
  { emoji: "❤️", label: "Heart" },
  { emoji: "🎉", label: "Celebrate" },
  { emoji: "👀", label: "Eyes" },
]
export function ChatReactionPickerExample() {
  return (
    <ChatReactionPicker
      options={options}
      selectedEmojis={["👍"]}
      triggerLabel="Add reaction"
      triggerTooltip="Add reaction"
      popupLabel="Choose a reaction"
      onSelect={() => undefined}
    />
  )
}
