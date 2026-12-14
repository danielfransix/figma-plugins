import { AlertCircleIcon, CheckIcon, CopyIcon } from "@ds/ui/icons";
import { Children, isValidElement, useEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@ds/ui/button";
import { remarkAttachmentSlots } from "./markdownAttachments.ts";

export function CopyButton({ text }: { text: string }): ReactElement {
  const [copied, setCopied] = useState(false);
  const [copying, setCopying] = useState(false);
  const [failed, setFailed] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (resetTimer.current) clearTimeout(resetTimer.current); }, []);
  const copy = async () => {
    setCopying(true);
    let accepted = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        accepted = true;
      } else accepted = fallbackCopy(text);
    } catch {
      accepted = fallbackCopy(text);
    }
    setCopying(false);
    setCopied(accepted);
    setFailed(!accepted);
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => { setCopied(false); setFailed(false); }, 2000);
  };
  return (
    <Button variant="ghost" size="icon-xs" loading={copying} className={failed ? "text-destructive-foreground" : undefined} aria-label={failed ? "Copy failed. Try again" : copied ? "Copied" : "Copy code"} title={failed ? "Copy failed. Select the code and copy it manually." : copied ? "Copied" : "Copy code"} onClick={copy}>
      {failed ? <AlertCircleIcon /> : copied ? <CheckIcon /> : <CopyIcon />}
      <span className="sr-only" role="status">{failed ? "Code could not be copied. Select it and copy manually." : copied ? "Code copied." : ""}</span>
    </Button>
  );
}

// Figma's plugin iframe can lack clipboard permission, so fall back to execCommand.
function fallbackCopy(text: string): boolean {
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    ta.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

function plainText(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(plainText).join("");
  if (isValidElement<{ children?: ReactNode }>(children)) return plainText(children.props.children);
  return "";
}

function CodeBlock({ children }: { children?: ReactNode }): ReactElement {
  const code = Children.toArray(children).find((child) => isValidElement<{ className?: string }>(child));
  const className = isValidElement<{ className?: string }>(code) ? code.props.className : "";
  const language = className?.match(/\blanguage-([^\s]+)/)?.[1] || "code";
  const text = plainText(children);
  return (
    <div className="min-w-0 overflow-hidden rounded-lg bg-[var(--ds-markdown-code-bg,var(--ds-control-bg))]">
      <div className="flex items-center justify-between gap-2 px-3 py-1 text-muted-foreground text-xs">
        <span className="min-w-0 truncate">{language}</span>
        <CopyButton text={text} />
      </div>
      <pre className="m-0 max-h-80 overflow-auto px-3 py-[var(--ds-vspace-3)] font-mono text-xs leading-relaxed"><code>{text}</code></pre>
    </div>
  );
}

// Keep component types stable across streamed updates. ReactMarkdown's default URL
// transform stays enabled; no raw-HTML plugin or untrusted HTML injection is used.
const components: Components = {
  h1: ({ node: _node, ...props }) => <h1 {...props} className="m-0 font-semibold text-[18px] leading-snug" />,
  h2: ({ node: _node, ...props }) => <h2 {...props} className="m-0 font-semibold text-[16px] leading-snug" />,
  h3: ({ node: _node, ...props }) => <h3 {...props} className="m-0 font-semibold text-[14px] leading-snug" />,
  h4: ({ node: _node, ...props }) => <h4 {...props} className="m-0 font-semibold text-sm leading-snug" />,
  h5: ({ node: _node, ...props }) => <h5 {...props} className="m-0 font-semibold text-sm leading-snug" />,
  h6: ({ node: _node, ...props }) => <h6 {...props} className="m-0 font-semibold text-muted-foreground text-sm leading-snug" />,
  p: ({ node: _node, ...props }) => <p {...props} className="m-0 [overflow-wrap:anywhere]" />,
  strong: ({ node: _node, ...props }) => <strong {...props} className="font-semibold" />,
  em: ({ node: _node, ...props }) => <em {...props} className="italic" />,
  del: ({ node: _node, ...props }) => <del {...props} className="line-through" />,
  ul: ({ node: _node, className, ...props }) => <ul {...props} className={`m-0 flex list-disc flex-col gap-y-[var(--ds-vspace-1)] ps-5 [&.contains-task-list]:list-none [&.contains-task-list]:ps-0 ${className || ""}`} />,
  ol: ({ node: _node, className, ...props }) => <ol {...props} className={`m-0 flex list-decimal flex-col gap-y-[var(--ds-vspace-1)] ps-5 ${className || ""}`} />,
  li: ({ node: _node, className, ...props }) => <li {...props} className={`min-w-0 [overflow-wrap:anywhere] [&>ol]:mt-[var(--ds-vspace-1)] [&>ul]:mt-[var(--ds-vspace-1)] [&>p+p]:mt-[var(--ds-vspace-2)] ${className || ""}`} />,
  input: ({ node: _node, checked, ...props }) => <input {...props} type="checkbox" checked={checked} disabled className="me-2 size-3.5 align-middle accent-current" aria-label={checked ? "Completed task" : "Incomplete task"} />,
  blockquote: ({ node: _node, ...props }) => <blockquote {...props} className="m-0 flex min-w-0 flex-col gap-y-[var(--ds-vspace-2)] rounded-md bg-secondary px-3 py-[var(--ds-vspace-2)] text-muted-foreground" />,
  a: ({ node: _node, href, ...props }) => <a {...props} href={href} target={href?.startsWith("#") ? undefined : "_blank"} rel="noopener noreferrer" className="rounded-sm text-[var(--ds-text)] underline underline-offset-2 hover:text-[var(--ds-text-secondary)] hover:decoration-2 [overflow-wrap:anywhere]" />,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  code: ({ node: _node, ...props }) => <code {...props} className="rounded bg-[var(--ds-markdown-code-bg,var(--ds-control-bg))] px-1 py-px font-mono text-[0.92em] [overflow-wrap:anywhere]" />,
  table: ({ node: _node, ...props }) => <div className="min-w-0 max-w-full overflow-x-auto rounded-md border border-secondary" role="region" aria-label="Table" tabIndex={0}><table {...props} className="min-w-full border-collapse text-start text-xs" /></div>,
  thead: ({ node: _node, ...props }) => <thead {...props} className="bg-secondary" />,
  th: ({ node: _node, ...props }) => <th {...props} className="px-3 py-[var(--ds-vspace-2)] font-semibold text-start align-top" />,
  td: ({ node: _node, ...props }) => <td {...props} className="px-3 py-[var(--ds-vspace-2)] align-top [overflow-wrap:anywhere]" />,
  tr: ({ node: _node, ...props }) => <tr {...props} className="even:bg-secondary/50" />,
  hr: ({ node: _node, ...props }) => <hr {...props} className="m-0 h-px border-0 bg-secondary" />,
  img: ({ node: _node, ...props }) => <img {...props} alt={props.alt || ""} loading="lazy" referrerPolicy="no-referrer" className="max-h-80 max-w-full rounded-md object-contain" />,
};

const remarkPlugins = [remarkGfm];

export function Markdown({ text, compact = false, attachments = [], preserveWhitespace = false }: {
  text: string;
  compact?: boolean;
  attachments?: readonly { offset: number; content: ReactNode }[];
  preserveWhitespace?: boolean;
}): ReactElement {
  const renderedComponents: Components = attachments.length ? {
    ...components,
    span: ({ node, children, ...props }) => {
      const index = node?.properties["data-figlink-attachment"];
      return index !== undefined ? <span>{attachments[Number(index)]?.content}</span> : <span {...props}>{children}</span>;
    },
  } : components;
  return (
    <div className={`flex min-w-0 max-w-full flex-col break-words text-sm leading-relaxed ${preserveWhitespace ? "[&_p]:whitespace-pre-wrap [&_li]:whitespace-pre-wrap" : ""} ${compact ? "gap-y-[var(--ds-vspace-2)] [&_h1]:text-[14px] [&_h2]:text-[14px] [&_h3]:text-sm" : "gap-y-[var(--ds-vspace-3)]"}`}>
      <ReactMarkdown remarkPlugins={attachments.length ? [...remarkPlugins, [remarkAttachmentSlots, { offsets: attachments.map(item => item.offset) }]] : remarkPlugins} components={renderedComponents}>{text}</ReactMarkdown>
    </div>
  );
}
