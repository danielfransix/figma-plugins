import { MessageList } from "@/components/chat-view/MessageList.tsx";
import type { ChatMessage } from "@/host/store.ts";
const messages: ChatMessage[] = [
  { id: "u1", kind: "user", text: "Make these settings feel native to Figma.", attachments: { nodes: 2, names: ["Settings panel", "Connection status"], image: false } },
  { id: "t1", kind: "tool", toolUseId: "a", name: "figma.get_selection", input: {}, status: "ok", result: "2 selected frames" },
  { id: "t2", kind: "tool", toolUseId: "b", name: "figma.get_node", input: { id: "12:34" }, status: "ok", result: "Frame Settings panel" },
  { id: "a1", kind: "assistant", text: "I'll use the shared theme tokens and compact controls.\n\n- Keep the current setup flow.\n- Check light and dark themes." },
  { id: "u2", kind: "user", text: "Great, go ahead.", attachments: { nodes: 0, names: [], image: false } },
  { id: "t3", kind: "tool", toolUseId: "c", name: "figma.set_fill", input: {}, status: "running" },
];
export function MessageListExample() {
  return (
    <div style={{ width: 380, height: 520, display: "flex", flexDirection: "column" }}>
      <MessageList messages={messages} busy={true} />
    </div>
  );
}
