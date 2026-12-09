import { useEffect, useRef, useState } from "react"
import { ChatReplyPreview, type ChatReplyTarget } from "@/components/chat/chat-reply-preview"
export function ChatReplyPreviewExample() {
  const sourceRef = useRef<HTMLDivElement>(null)
  const dismissalRef = useRef<"cancel" | "send">("cancel")
  const [target, setTarget] = useState<ChatReplyTarget | null>(null)
  useEffect(() => {
    if (sourceRef.current) {
      setTarget({ source: sourceRef.current, width: 260, firstInGroup: true })
    }
  }, [])
  return (
    <div
      style={{ width: 380, height: 200 }}
      className="relative overflow-hidden rounded-xl border bg-popover"
    >
      <div ref={sourceRef} style={{ width: 260 }} className="absolute left-4 top-24 h-10 opacity-0" />
      {target && (
        <ChatReplyPreview
          target={target}
          side="incoming"
          author="FigLink Agent"
          replyLabel="Replying to FigLink Agent"
          cancelLabel="Cancel reply"
          dismissalRef={dismissalRef}
          onCancel={() => undefined}
        >
          Keep the current setup flow and check both themes.
        </ChatReplyPreview>
      )}
    </div>
  )
}
