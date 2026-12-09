import { MessageItem } from "@/components/chat-view/Messages.tsx";
import type { ChatMessage } from "@/host/store.ts";
const messages: ChatMessage[] = [
  { id: "u1", kind: "user", text: "Make these settings feel native to Figma.", attachments: { nodes: 2, names: ["Settings panel", "Connection status"], image: false } },
  { id: "a1", kind: "assistant", text: "I'll use the shared **theme tokens** and compact controls.\n\n- Keep the setup flow\n- Check dark mode" },
  { id: "th1", kind: "thinking", text: "The user wants native styling. Check tokens first." },
  { id: "t1", kind: "tool", toolUseId: "a", name: "figma.get_selection", input: {}, status: "ok", result: "2 selected frames" },
  { id: "n1", kind: "notice", text: "Switched to a new model for this chat." },
  { id: "e1", kind: "error", text: "Connection lost. Start the local agent host, then reconnect." },
];
export function MessageItemExample() {
  return (
    <div style={{ width: 380, display: "flex", flexDirection: "column", gap: 12, padding: 16 }}>
      {messages.map((m) => <MessageItem key={m.id} message={m} />)}
    </div>
  );
}
