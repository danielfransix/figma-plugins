import { SetupPanel } from "@/components/setup/SetupPanel.tsx";
import { getChatStore, defaultSettings } from "@/host/store.ts";
const folder = "C:/projects/figma-plugins";
const now = Date.now();
let seeded = false;
function seed() {
  if (seeded) return;
  seeded = true;
  getChatStore().setState({
    connection: "connected",
    settings: { ...defaultSettings(), placement: "builtin", folder },
    agents: { claude: { installed: true, version: "2.1.0" }, codex: { installed: true, version: "0.5.0" } },
    folders: [folder, "C:/projects/design-system"],
    folderCheck: {
      path: folder, ok: true,
      sessions: {
        claude: [{ id: "s1", title: "Native plugin settings", updatedAt: now - 3600_000 }],
        codex: [{ id: "s2", title: "Refactor shortcut control", updatedAt: now - 86400_000 }],
      },
    },
    conversations: [],
    activeChat: null,
  });
}
export function SetupPanelExample() {
  seed();
  return (
    <div style={{ width: 380, height: 640, display: "flex", flexDirection: "column" }}>
      <SetupPanel />
    </div>
  );
}
