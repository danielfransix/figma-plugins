import { ToolActivityGroup } from "@/components/chat-view/Messages.tsx";
type Tool = Parameters<typeof ToolActivityGroup>[0]["messages"][number];
const messages: Tool[] = [
  { id: "t1", kind: "tool", toolUseId: "a", name: "figma.get_selection", input: {}, status: "ok", result: "2 selected frames" },
  { id: "t2", kind: "tool", toolUseId: "b", name: "figma.get_node", input: { id: "12:34" }, status: "error", result: "Node not found" },
  { id: "t3", kind: "tool", toolUseId: "c", name: "figma.set_fill", input: {}, status: "running" },
];
export function ToolActivityGroupExample() {
  return (
    <div style={{ width: 380, display: "flex", flexDirection: "column", gap: 12, padding: 16 }}>
      <ToolActivityGroup messages={messages} working={true} />
      <ToolActivityGroup messages={messages.slice(0, 2)} working={false} defaultOpen />
    </div>
  );
}
