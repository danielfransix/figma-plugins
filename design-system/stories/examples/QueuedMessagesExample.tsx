import { QueuedMessages } from "@/components/chat-view/QueuedMessages.tsx";
const items = [
  { messageId: "q1", text: "Also check the dark theme contrast on the status badges." },
  { messageId: "q2", text: "Then export the final frames", attachments: 2 },
];
export function QueuedMessagesExample() {
  return (
    <div style={{ width: 380, padding: 16 }}>
      <QueuedMessages items={items} onSteer={() => true} onCancel={() => true} onEdit={async () => true} />
    </div>
  );
}
