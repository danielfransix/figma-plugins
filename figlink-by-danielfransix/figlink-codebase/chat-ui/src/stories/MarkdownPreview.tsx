import { MessageItem } from "../components/chat-view/Messages.tsx";
import type { ChatMessage } from "../host/store.ts";

const samples = {
  mixed: [
    "# Shared components",
    "",
    "Use **clear emphasis**, *supporting emphasis*, and `semantic tokens`. Keep ~~outdated labels~~ out of the interface.",
    "",
    "## Interface groups",
    "",
    "- Connection",
    "  - Figma link",
    "  - Built-in chat",
    "- Session selection",
    "  1. New session",
    "  2. Previous session",
    "",
    "### Review notes",
    "",
    "- [x] Keep one label per field",
    "- [ ] Review long content in both themes",
    "",
    "> A quiet filled container can group related controls without a perimeter stroke.",
    "",
    "Read the [Figma theming guide](https://developers.figma.com/docs/plugins/css-variables/).",
    "",
    "| Component | Surface | State |",
    "| --- | --- | --- |",
    "| Session picker | Filled | Selected |",
    "| Pairing token | Filled | Invalid |",
    "",
    "```tsx",
    'const nextMessage = "Keep the raw Markdown source unchanged.";',
    "sendMessage(nextMessage);",
    "```",
    "",
    "---",
    "",
    "#### Follow-up",
    "",
    "Retain the source while formatting its display.",
  ].join("\n"),
  lists: [
    "## Work items",
    "",
    "1. Review the setup screen",
    "   - Keep the folder label",
    "   - Keep the session choice",
    "     - New session",
    "     - Previous session",
    "2. Review the conversation",
    "   - [x] Plain text",
    "   - [x] **Bold** and *italic* text",
    "   - [ ] Tables and long code",
    "",
    "> Keep essential errors next to the action.",
    ">",
    "> Avoid repeating the selected folder below its own control.",
  ].join("\n"),
  table: [
    "## Component decisions",
    "",
    "| Component | Primary content | Optional metadata |",
    "| :--- | :--- | :--- |",
    "| Session dropdown | A session title that can be much longer than the current plugin width | Agent and relative time appear in the popup |",
    "| Queue | The complete original queued message, shortened only for its row preview | Attachment count |",
    "| Status | `Figma link` and `Built-in chat` | File name or local host |",
    "",
    "[Documentation](https://developers.figma.com/docs/plugins/css-variables/)",
  ].join("\n"),
  code: [
    "## Code and inline values",
    "",
    "Keep `--ds-container-bg` separate from the raw message source.",
    "",
    "```tsx",
    'const message = "## My request\\n\\n- Keep **emphasis**\\n- Keep `inline code`";',
    "sendMessage(message);",
    "```",
    "",
    "```json",
    '{ "kind": "user", "text": "**Use the selected layers**" }',
    "```",
    "",
    "```",
    "A code block without a language label.",
    "```",
  ].join("\n"),
  long: [
    "## Long content",
    "",
    "Keep a long technical value intact:",
    "",
    `\`workspace_${"sharedcomponent".repeat(16)}\``,
    "",
    "A paragraph can continue across several lines while the bubble remains within the available plugin width. ".repeat(8),
    "",
    "```ts",
    `const longValue = "${"preserve-the-source-".repeat(18)}";`,
    "```",
  ].join("\n"),
};

export type MarkdownPreviewSample = keyof typeof samples;
export type MarkdownPreviewSurface = "conversation" | "user" | "assistant";

/** Actual user/assistant message presentation. Strings go to MessageItem intact.
 * Nothing mounts App, sends a message, or starts an agent. */
export function MarkdownPreview({ sample = "mixed", surface = "conversation" }: {
  sample?: MarkdownPreviewSample;
  surface?: MarkdownPreviewSurface;
}) {
  const text = samples[sample];
  const user: ChatMessage = {
    id: "markdown-user",
    kind: "user",
    text: surface === "conversation" ? "Use **Markdown** for the reply.\n\n- Keep `code` intact.\n- Group the notes with headings." : text,
    attachments: { nodes: 0, names: [], image: false },
  };
  const assistant: ChatMessage = { id: "markdown-assistant", kind: "assistant", text };

  return <div id="figlink-chat-root" className="ds-surface p-[var(--ds-inset)]">
    <div className="flex min-w-0 flex-col gap-y-[var(--ds-vgap-section,var(--ds-gap-section))]">
      {surface !== "assistant" ? <MessageItem message={user} /> : null}
      {surface !== "user" ? <MessageItem message={assistant} /> : null}
    </div>
  </div>;
}
