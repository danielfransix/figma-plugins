import { Header } from "@/components/chat-view/Header.tsx";
import type { ActiveChat } from "@/host/store.ts";
const chat: ActiveChat = {
  chatId: "example", sessionId: null, title: "Native plugin settings",
  starting: false, preparing: false, state: "idle", queued: 0, queue: [], messages: [],
  usage: { inputTokens: 1200, outputTokens: 340, costUsd: 0 },
};
export function HeaderExample() {
  return (
    <div style={{ width: 380 }}>
      <Header chat={chat} folder="C:/projects/figma-plugins" onNewChat={() => undefined} onOpenSetup={() => undefined} />
    </div>
  );
}
