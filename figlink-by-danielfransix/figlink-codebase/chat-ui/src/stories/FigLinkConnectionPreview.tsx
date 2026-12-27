import { useState } from "react";
import { ConnectionPanel } from "../components/setup/ConnectionPanel.tsx";
import { AgentPicker, Segmented } from "../components/setup/SetupPanel.tsx";
import type { ConnectionStatus } from "../host/client.ts";
import type { AgentId } from "../host/protocol.ts";

/** The actual connection presentation and setup choices, with local-only events. */
export function FigLinkConnectionPreview({ state = "disconnected" }: {
  state?: "disconnected" | "connecting" | "autherror" | "connected";
}) {
  const [token, setToken] = useState("");
  const [override, setOverride] = useState<ConnectionStatus | null>(null);
  const [placement, setPlacement] = useState<"external" | "builtin">("builtin");
  const [agent, setAgent] = useState<AgentId>("claude");
  const connection = override ?? (state === "autherror" ? "auth-failed" : state);
  const pairing = <ConnectionPanel
    connection={connection}
    error={override === null && state === "autherror" ? "bad token" : connection === "disconnected" ? "Connection closed" : null}
    hostVersion="1.0.0" token={token} onTokenChange={setToken}
    onConnect={() => setOverride("connected")} onDisconnect={() => setOverride("disconnected")}
  />;
  return (
    <div id="figlink-chat-root" className="h-full min-h-0">
      <div className="figlink-setup flex h-full min-h-0 flex-col gap-[var(--ds-gap-section,24px)] overflow-y-auto p-[var(--ds-inset,16px)]">
        <Segmented label="Chat location" value={placement} onChange={setPlacement} options={[{ value: "external", label: "External agent" }, { value: "builtin", label: "Built-in chat" }]} />
        {placement === "builtin" && connection !== "connected" ? pairing : null}
        {placement === "builtin" && connection === "connected" ? (
          <div className="flex flex-col gap-[var(--ds-gap-group,16px)]">
            <AgentPicker value={agent} onChange={setAgent} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
