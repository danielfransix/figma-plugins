import { CommentChip } from "@/components/chat-view/CommentPicker.tsx";
const comment = {
  kind: "comment" as const, id: "c1", fileKey: "abc123", author: "maya", resolved: false, nodeId: "12:34",
  message: "The spacing on this card feels too tight, can we use the inset token?",
  replies: [{ author: "daniel", message: "Agreed, will fix." }],
};
export function CommentChipExample() {
  return (
    <div style={{ width: 380, padding: 16, display: "flex", flexDirection: "column", gap: 12, alignItems: "flex-start" }}>
      <CommentChip comment={comment} onRemove={() => undefined} />
      <CommentChip comment={{ ...comment, id: "c2", author: "lee", resolved: true, nodeId: undefined, message: "Looks good now.", replies: [] }} onRemove={() => undefined} />
    </div>
  );
}
