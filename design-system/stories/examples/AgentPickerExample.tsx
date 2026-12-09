import { useState } from "react";
import { AgentPicker } from "@/components/setup/SetupPanel.tsx";
export function AgentPickerExample() {
  const [agent, setAgent] = useState<"claude" | "codex">("claude");
  return (
    <div style={{ width: 380, padding: 16 }}>
      <AgentPicker value={agent} onChange={setAgent} />
    </div>
  );
}
