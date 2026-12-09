import { ChatComposer } from "@/components/chat-view/ChatComposer.tsx";
import { getChatStore, defaultSettings } from "@/host/store.ts";
import type { DraftAttachment } from "@/host/store.ts";
let seeded = false;
function seed() {
  if (seeded) return;
  seeded = true;
  getChatStore().setState({
    connection: "connected",
    settings: { ...defaultSettings(), placement: "builtin", folder: "C:/projects/figma-plugins" },
    agents: { claude: { installed: true }, codex: { installed: true } },
    models: { claude: [{ id: "sonnet", label: "Sonnet" }, { id: "opus", label: "Opus" }], codex: [{ id: "gpt-5", label: "GPT-5" }] },
  });
}
const drafts: DraftAttachment[] = [
  { id: "n1", kind: "node", name: "Settings panel", nodeId: "1:2", nodeType: "FRAME", status: "ready" },
  { id: "n2", kind: "node", name: "Connection status", nodeId: "1:3", nodeType: "FRAME", status: "ready" },
  { id: "f1", kind: "file", name: "notes.md", path: "C:/notes.md", status: "ready" },
];
export function ChatComposerExample() {
  seed();
  return (
    <div style={{ width: 380 }}>
      <ChatComposer
        selectionCount={2} selectionAttached={true} shortcutLabel="Ctrl+Shift+L" hasMessages={true}
        busy={false}
        queue={[{ messageId: "q1", text: "Also check dark mode contrast." }]}
        onSteerQueued={() => undefined} onCancelQueued={() => undefined} onEditQueued={async () => true}
        drafts={drafts} attachError={null}
        onAttachSelection={() => undefined} onPickFiles={() => undefined} onAttachFile={() => undefined}
        onRemoveAttachment={() => undefined} onAbort={() => undefined} onSend={() => undefined}
      />
    </div>
  );
}
