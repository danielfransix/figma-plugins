import { ChatView } from "@/components/chat-view/ChatView.tsx";
import { getChatStore, defaultSettings } from "@/host/store.ts";
import type { ActiveChat } from "@/host/store.ts";
const chat: ActiveChat = {
  chatId: "example", sessionId: null, title: "Native plugin settings", agent: "claude", model: "sonnet", mode: "native",
  starting: false, preparing: false, state: "idle", queued: 0, queue: [],
  usage: { inputTokens: 1200, outputTokens: 340, costUsd: 0 },
  messages: [
    { id: "u1", kind: "user", text: "Make these settings feel native to Figma.", attachments: { nodes: 2, names: ["Settings panel", "Connection status"], image: false } },
    { id: "a1", kind: "assistant", text: "I'll use the shared theme tokens, compact controls, and clear section dividers.\n\n- Keep the current setup flow.\n- Check light and dark themes." },
  ],
};
let seeded = false;
function seed() {
  if (seeded) return;
  seeded = true;
  getChatStore().setState({
    connection: "connected",
    settings: { ...defaultSettings(), placement: "builtin", folder: "C:/projects/figma-plugins" },
    agents: { claude: { installed: true, version: "2.1.0" }, codex: { installed: true, version: "0.5.0" } },
    models: {
      claude: [{ id: "sonnet", label: "Sonnet" }, { id: "opus", label: "Opus" }],
      codex: [{ id: "gpt-5", label: "GPT-5" }],
    },
    activeChat: chat,
    fileInfo: null,
  });
}
export function ChatViewExample() {
  seed();
  return (
    <div style={{ width: 380, height: 640, display: "flex", flexDirection: "column" }}>
      <ChatView onOpenSetup={() => undefined} />
    </div>
  );
}
