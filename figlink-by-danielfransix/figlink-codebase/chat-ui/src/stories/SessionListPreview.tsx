import { useId, useMemo, useState } from "react";
import { SessionPicker, type PickedSession, type TaggedSession } from "../components/setup/SessionPicker.tsx";
import { Button } from "@ds/ui/button";
import type { AgentId } from "../host/protocol.ts";

/** Actual session dropdown with local choice only. Its popup owns overflow. */
export function SessionListPreview({ content = "short", initialSelection = "new" }: {
  content?: "short" | "long";
  initialSelection?: "new" | "existing";
}) {
  const label = useId();
  const sessions = useMemo<TaggedSession[]>(() => {
    const now = Date.now();
    return Array.from({ length: content === "long" ? 18 : 2 }, (_, index) => ({
      id: `session-${index}`,
      agent: (index % 2 ? "codex" : "claude") as AgentId,
      title: index === 1 ? "Review shared components and selected state hierarchy" : `Design workspace ${index + 1}`,
      updatedAt: now - (index + 1) * 3_600_000,
    }));
  }, [content]);
  const [selected, setSelected] = useState<PickedSession>(() => initialSelection === "existing" ? {
    id: sessions[1].id, agent: sessions[1].agent, title: sessions[1].title,
  } : null);

  return <div id="figlink-chat-root" className="ds-surface p-[var(--ds-inset)]">
    <section className="flex min-w-0 flex-col gap-[var(--ds-gap-group)]" aria-labelledby={label}>
      <h2 id={label} className="ds-title">Session</h2>
      <SessionPicker sessions={sessions} value={selected} onPick={setSelected} aria-labelledby={label} />
      <Button>{selected === null ? "Start chat" : "Resume chat"}</Button>
    </section>
  </div>;
}
