import { useState } from "react";
import { SessionPicker } from "@/components/setup/SessionPicker.tsx";
import type { PickedSession, TaggedSession } from "@/components/setup/SessionPicker.tsx";
const now = Date.now();
const sessions: TaggedSession[] = [
  { id: "s1", title: "Native plugin settings", updatedAt: now - 3600_000, agent: "claude" },
  { id: "s2", title: "Refactor shortcut control", updatedAt: now - 86400_000, agent: "codex" },
  { id: "s3", title: "Review composer drafts", updatedAt: now - 5 * 86400_000, agent: "claude" },
];
export function SessionPickerExample() {
  const [value, setValue] = useState<PickedSession>(null);
  return (
    <div style={{ width: 380, padding: 16 }}>
      <SessionPicker sessions={sessions} value={value} onPick={setValue} aria-label="Session" />
    </div>
  );
}
