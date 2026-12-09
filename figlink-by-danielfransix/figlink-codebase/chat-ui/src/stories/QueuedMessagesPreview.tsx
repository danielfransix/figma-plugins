import { useRef, useState } from "react";
import { QueuedMessages } from "../components/chat-view/QueuedMessages.tsx";
import type { QueueItem } from "../host/protocol.ts";

export type QueuePreviewScenario = "stacked" | "attachments" | "long" | "empty";

function examples(scenario: QueuePreviewScenario): QueueItem[] {
  if (scenario === "empty") return [];
  if (scenario === "attachments") return [
    { messageId: "attachment-1", text: "", attachments: 2 },
    { messageId: "attachment-2", text: "Use the attached settings screen.", attachments: 1 },
  ];
  if (scenario === "long") return [
    { messageId: "long-1", text: "Apply the shared type, spacing and filled-container rules to the connection panel, session dropdown, queued-message controls and attachment previews while keeping the existing interactions available.", attachments: 2 },
    { messageId: "long-2", text: "Keep section labels concise and preserve the full text when I edit this queued message." },
  ];
  return [
    { messageId: "queued-1", text: "Use Plus Jakarta Sans throughout." },
    { messageId: "queued-2", text: "Keep the controls borderless." },
    { messageId: "queued-3", text: "Use a dropdown for session history." },
  ];
}

/** The production queue with local async callbacks. No host or agent is mounted. */
export function QueuedMessagesPreview({
  scenario = "stacked",
  editOutcome = "save",
  disabled = false,
  notice,
}: {
  scenario?: QueuePreviewScenario;
  editOutcome?: "save" | "reject";
  disabled?: boolean;
  notice?: string;
}) {
  const [items, setItems] = useState<QueueItem[]>(() => examples(scenario));
  const current = useRef(items);
  current.current = items;

  const remove = async (messageId: string) => {
    if (disabled || !current.current.some(item => item.messageId === messageId)) return false;
    const next = current.current.filter(item => item.messageId !== messageId);
    current.current = next;
    setItems(next);
    return true;
  };

  const edit = async (messageId: string, text: string, expectedText?: string) => {
    const item = current.current.find(candidate => candidate.messageId === messageId);
    if (disabled || editOutcome === "reject" || !item || (expectedText !== undefined && item.text !== expectedText)) return false;
    const next = current.current.map(candidate => candidate.messageId === messageId ? { ...candidate, text } : candidate);
    current.current = next;
    setItems(next);
    return true;
  };

  return <div id="figlink-chat-root" className="ds-surface p-[var(--ds-inset)]">
    <QueuedMessages items={items} notice={notice} disabled={disabled} onSteer={remove} onCancel={remove} onEdit={edit} />
  </div>;
}
