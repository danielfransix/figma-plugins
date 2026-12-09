import { useState } from "react";
import { ConnectionPanel } from "@/components/setup/ConnectionPanel.tsx";
export function ConnectionPanelExample() {
  const [token, setToken] = useState("");
  return (
    <div style={{ width: 380, display: "flex", flexDirection: "column", gap: 16 }}>
      <ConnectionPanel connection="disconnected" error={null} hostVersion={null} token={token} onTokenChange={setToken} onConnect={() => undefined} onDisconnect={() => undefined} />
      <ConnectionPanel connection="auth-failed" error="bad token" hostVersion={null} token="abc" onTokenChange={setToken} onConnect={() => undefined} onDisconnect={() => undefined} />
      <ConnectionPanel presentation="status" connection="connected" error={null} hostVersion="0.4.2" figmaToken="present" token="abc" onTokenChange={setToken} onConnect={() => undefined} onDisconnect={() => undefined} />
    </div>
  );
}
