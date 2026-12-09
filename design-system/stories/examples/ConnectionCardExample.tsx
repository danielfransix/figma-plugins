import { ConnectionCard } from "@/components/setup/SetupPanel.tsx";
import { getChatStore, defaultSettings } from "@/host/store.ts";
let seeded = false;
function seed() {
  if (seeded) return;
  seeded = true;
  getChatStore().setState({
    connection: "connected",
    hostVersion: "0.4.2",
    figmaToken: "present",
    settings: { ...defaultSettings(), placement: "builtin", folder: "C:/projects/figma-plugins", token: "figlink-demo-token" },
  });
}
export function ConnectionCardExample() {
  seed();
  return (
    <div style={{ width: 380, padding: 16 }}>
      <ConnectionCard presentation="status" />
    </div>
  );
}
