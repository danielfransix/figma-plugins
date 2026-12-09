import { ModelMenu } from "@/components/chat-view/ModelMenu.tsx";
import { getChatStore, defaultSettings } from "@/host/store.ts";
let seeded = false;
function seed() {
  if (seeded) return;
  seeded = true;
  getChatStore().setState({
    connection: "connected",
    settings: { ...defaultSettings(), placement: "builtin", folder: "C:/projects/figma-plugins" },
    agents: { claude: { installed: true, version: "2.1.0" }, codex: { installed: true, version: "0.5.0" } },
    models: {
      claude: [{ id: "sonnet", label: "Sonnet", efforts: ["low", "medium", "high"] }, { id: "opus", label: "Opus", efforts: ["medium", "high"] }],
      codex: [{ id: "gpt-5", label: "GPT-5" }],
    },
  });
}
export function ModelMenuExample() {
  seed();
  return (
    <div style={{ width: 380, padding: 16, minHeight: 60 }}>
      <ModelMenu hasMessages={false} />
    </div>
  );
}
