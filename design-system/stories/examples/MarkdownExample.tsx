import { Markdown } from "@/components/chat-view/Markdown.tsx";
const text = `## Plan
I'll update the **settings panel** using \`--ds-inset\` tokens.
- Keep the setup flow
- Check light and dark themes
\`\`\`ts
const gap = "var(--ds-gap-related)";
\`\`\`
| Token | Value |
| --- | --- |
| inset | 16px |
`;
export function MarkdownExample() {
  return (
    <div style={{ width: 380, padding: 16 }}>
      <Markdown text={text} />
    </div>
  );
}
