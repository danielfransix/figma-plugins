import { useState } from "react";
import { ConnectionPanel } from "../components/setup/ConnectionPanel.tsx";
import type { ConnectionStatus } from "../host/client.ts";

/** Native Status markup plus the actual host status presentation.
 * Selection and pairing actions are local; no plugin or agent service is used. */
export function StatusConnectionsPreview({ scenario = "connected" }: {
  scenario?: "connected" | "disconnected" | "longfilename";
}) {
  const figmaConnected = scenario !== "disconnected";
  const [host, setHost] = useState<ConnectionStatus>(scenario === "disconnected" ? "disconnected" : "connected");
  const [token, setToken] = useState("");
  const file = scenario === "longfilename"
    ? "FigLink — shared design system, plugin settings and connection status explorations"
    : "FigLink UI";

  return <div id="figlink-chat-root" className="ds-surface p-[var(--ds-inset)]">
    <section className="ds-connections-panel" aria-label="Connections">
      <section className="ds-connection flex flex-col gap-[var(--ds-gap-related)]" aria-label="Figma link">
        <div className="ds-connection-header">
          <h2 className="ds-connection-name">Figma link</h2>
          <span className={`ds-connection-state ${figmaConnected ? "ds-connection-state--success" : "ds-connection-state--warning"}`} role="status">
            <span className="ds-connection-dot" aria-hidden="true" />
            {figmaConnected ? "Connected" : "Disconnected"}
          </span>
        </div>
        {figmaConnected ? <div className="ds-connection-detail" title={file}>{file}</div> : null}
      </section>
      <div className="ds-connection">
        <ConnectionPanel presentation="status" connection={host} error={null} hostVersion={null} token={token} onTokenChange={setToken} onConnect={() => setHost("connected")} onDisconnect={() => setHost("disconnected")} />
      </div>
    </section>
  </div>;
}
