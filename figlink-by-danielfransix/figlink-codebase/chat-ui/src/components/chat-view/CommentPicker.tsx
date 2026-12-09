import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { BoxSelectIcon, CheckIcon, MessageSquareIcon, SearchIcon, XIcon } from "@ds/ui/icons";
import { Avatar, AvatarFallback } from "@ds/ui/avatar";
import { Button } from "@ds/ui/button";
import { IconButton } from "@ds/ui/icon-button";
import { Input } from "@ds/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "@ds/ui/popover";
import { Spinner } from "@ds/ui/spinner";
import { cn } from "@ds/lib/utils";
import { authorName, filterThreads, shortText, sortThreads } from "@/host/comments.ts";
import type { CommentAttachment } from "@/host/protocol.ts";
import { chatActions, useStore } from "@/host/useStore.ts";
import { effectiveFileKey } from "@/host/store.ts";

/** Paste-a-link field that saves the file key for the current file. Shared by the picker and the header. */
export function FileLinkField({ onSaved }: { onSaved?: () => void }): ReactElement {
  const actions = chatActions();
  const [link, setLink] = useState("");
  const saveLink = () => {
    if (actions.setCommentFile(link)) {
      setLink("");
      onSaved?.();
    }
  };
  return (
    <div className="flex items-center gap-x-1 gap-y-[var(--ds-vspace-1)]">
      <Input size="sm" className="min-w-0 flex-1" value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveLink()} placeholder="figma.com/design/…" aria-label="Figma file link" />
      <Button type="button" size="sm" variant="secondary" onClick={saveLink} disabled={!link.trim()}>Use</Button>
    </div>
  );
}

/** Button plus searchable popover listing the file's comment threads (several can be attached). */
export function CommentPicker({ disabled }: { disabled?: boolean }): ReactElement {
  const actions = chatActions();
  const comments = useStore((s) => s.comments);
  const drafts = useStore((s) => s.draftAttachments);
  const fileKey = useStore((s) => effectiveFileKey(s));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const attached = useMemo(() => new Set(drafts.filter((d) => d.kind === "comment").map((d) => d.id)), [drafts]);
  const threads = useMemo(() => filterThreads(sortThreads(comments.threads), query), [comments.threads, query]);

  useEffect(() => {
    if (open && fileKey) void actions.loadComments();
  }, [open, fileKey]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button type="button" size="icon-sm" variant="ghost" aria-label="Attach Figma comments" title="Attach Figma comments" disabled={disabled} />}>
        <MessageSquareIcon />
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" inset="compact" className="w-80 max-w-[calc(100vw-24px)]">
        <div className="flex w-full min-w-0 flex-col gap-x-2 gap-y-[var(--ds-vspace-2)]">
          {!fileKey ? (
            <p className="m-0 text-muted-foreground text-xs">This plugin cannot read the file key. Paste a link to this Figma file.</p>
          ) : (
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute start-2 top-2 size-3.5 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search comments" aria-label="Search comments" className="ps-7" />
            </div>
          )}
          {(!fileKey || comments.status === "error") && <FileLinkField />}
          {comments.status === "error" && comments.error && (
            <p role="alert" className="m-0 text-destructive-foreground text-xs leading-normal">
              {comments.error}
              {comments.needsToken && " Open figlink-codebase/.env, set FIGMA_TOKEN, restart the agent host."}
            </p>
          )}
          {comments.status === "loading" && <div className="flex items-center gap-x-2 gap-y-[var(--ds-vspace-2)] text-muted-foreground text-xs"><Spinner className="size-3" /> Loading comments</div>}
          {comments.status === "ready" && threads.length === 0 && <p className="m-0 text-muted-foreground text-xs">{query ? "No matching comments." : "No comments in this file."}</p>}
          <ul className="m-0 flex max-h-64 list-none flex-col gap-x-1 gap-y-[var(--ds-vspace-1)] overflow-y-auto p-0">
            {threads.map((t) => {
              const id = "comment-" + t.id;
              const on = attached.has(id);
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => (on ? actions.removeAttachment(id) : actions.attachComment(t))}
                    className={cn("flex w-full cursor-pointer items-start gap-x-2 gap-y-[var(--ds-vspace-2)] rounded-md bg-transparent p-2 text-start text-[var(--ds-overlay-text)] text-xs hover:text-muted-foreground active:text-muted-foreground", on && "bg-[var(--ds-overlay-selected)] hover:bg-[var(--ds-selected-hover)]")}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex gap-x-1 gap-y-[var(--ds-vspace-1)] font-medium"><span className="truncate">{authorName(t.author)}</span><span className="shrink-0 font-normal text-muted-foreground">{t.resolvedAt ? "resolved" : "open"}{t.replies.length ? ` · ${t.replies.length} ${t.replies.length === 1 ? "reply" : "replies"}` : ""}</span></span>
                      <span className="line-clamp-2 break-words">{t.message}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Composer chip for an attached comment: hover shows the full thread. */
export function CommentChip({ comment, onRemove }: { comment: CommentAttachment; onRemove: () => void }): ReactElement {
  const actions = chatActions();
  const [error, setError] = useState<string | null>(null);
  const select = async () => setError(await actions.selectCommentLayer(comment.nodeId as string));
  return (
    <Popover>
      <PopoverTrigger openOnHover delay={200} closeDelay={150} render={<div className="flex h-6 max-w-48 min-w-0 items-center gap-x-1 gap-y-[var(--ds-vspace-1)] rounded-md bg-[var(--ds-control-bg)] ps-1.5 pe-1 text-foreground text-xs hover:bg-[var(--ds-control-hover)] active:bg-[var(--ds-selected-hover)]" />}>
        <MessageSquareIcon className="size-3 shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-medium">{comment.author}</span>
        <span className="min-w-0 truncate opacity-70">{shortText(comment.message)}</span>
        <button type="button" aria-label={`Remove comment by ${comment.author}`} onClick={onRemove} className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:text-foreground active:text-foreground">
          <XIcon className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" className="w-fit max-w-72">
        {/* Flat thread like Figma: the comment and every reply sit at one level, oldest first. */}
        <span className="flex w-64 max-w-64 flex-col gap-x-1 gap-y-[var(--ds-vspace-3,12px)] text-start">
          <span className="flex items-center justify-between gap-x-2 font-semibold">Comment{comment.resolved && <span className="inline-flex items-center gap-x-1 font-medium text-success-foreground"><CheckIcon className="size-3" />Resolved</span>}</span>
          {[{ author: comment.author, message: comment.message }, ...comment.replies].map((entry, i) => (
            <span key={i} className="flex items-start gap-x-2">
              <Avatar className="size-6 shrink-0"><AvatarFallback>{entry.author.slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>
              <span className="flex min-w-0 flex-col">
                <span className="flex items-center gap-x-1.5">
                  <span className="font-medium">{entry.author}</span>
                </span>
                <span className="whitespace-pre-wrap break-words">{entry.message}</span>
              </span>
            </span>
          ))}
          {comment.nodeId && (
            <IconButton size="icon-sm" variant="secondary" label="Select layer" tooltip="Select and zoom to the pinned layer" onClick={select}><BoxSelectIcon /></IconButton>
          )}
          {error && <span role="alert" className="text-destructive-foreground">{error}</span>}
        </span>
      </PopoverPopup>
    </Popover>
  );
}
