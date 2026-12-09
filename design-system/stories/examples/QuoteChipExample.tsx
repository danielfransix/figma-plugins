import { QuoteChip } from "@/components/chat-view/QuoteChip.tsx";
const quotes = [
  { id: "1", kind: "quote" as const, speaker: "agent" as const, text: "I'll use the shared theme tokens and compact controls.", status: "ready" as const },
  { id: "2", kind: "quote" as const, speaker: "user" as const, text: "Make these settings feel native to Figma.", status: "ready" as const },
];
export function QuoteChipExample() {
  return (
    <div style={{ width: 380, padding: 16, display: "flex", flexDirection: "column", gap: 12, alignItems: "flex-start" }}>
      <QuoteChip quotes={quotes.slice(0, 1)} onRemove={() => undefined} />
      <QuoteChip quotes={quotes} onRemove={() => undefined} />
    </div>
  );
}
