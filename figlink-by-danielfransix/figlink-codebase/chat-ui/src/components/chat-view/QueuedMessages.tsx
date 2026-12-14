import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { ArrowUpIcon, CopyIcon, EditIcon, EllipsisIcon, PaperclipIcon, QueueIcon, TrashIcon } from "@ds/ui/icons";
import { Button } from "@ds/ui/button";
import { IconButton } from "@ds/ui/icon-button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@ds/ui/menu";
import { Textarea } from "@ds/ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@ds/ui/tooltip";
import type { QueueItem } from "@/host/protocol.ts";

type QueueControl = (messageId: string) => boolean | void | Promise<boolean | void>;
type EditDraft = { messageId: string; original: string; text: string; attachments: number };

export type QueuedMessagesProps = {
  items: QueueItem[];
  notice?: string;
  disabled?: boolean;
  onSteer: QueueControl;
  onCancel: QueueControl;
  onEdit: (messageId: string, text: string, expectedText?: string) => Promise<boolean>;
};

function QueueRow({ item, disabled, editing, canEdit, onBeginEdit, onSteer, onCancel, children }: {
  item: QueueItem;
  disabled: boolean;
  editing: boolean;
  canEdit: boolean;
  onBeginEdit: () => void;
  onSteer: QueueControl;
  onCancel: QueueControl;
  children?: ReactElement;
}) {
  const [pending, setPending] = useState<"steer" | "remove" | null>(null);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const locked = disabled || pending !== null || editing;
  const attachments = item.attachments ?? 0;
  const additions = (item.attachmentDetails || []).map(attachment => {
    if (attachment.kind === "node") return "Layer: " + attachment.name;
    if (attachment.kind === "file") return "File: " + attachment.name;
    if (attachment.kind === "image") return "Saved image";
    if (attachment.kind === "quote") return "Quote: " + attachment.text.slice(0, 240);
    return "Comment by " + attachment.author + ": " + attachment.message.slice(0, 240);
  });
  if (item.context?.fileName) additions.push("Figma file: " + item.context.fileName);
  const additionLabel = additions.join("\n") || attachments + (attachments === 1 ? " attachment" : " attachments");
  const body = item.text.trim().replace(/\s+/g, " ");
  const preview = body || (attachments ? attachments + (attachments === 1 ? " attachment" : " attachments") : "Empty message");

  const act = async (kind: "steer" | "remove") => {
    if (locked || inFlight.current) return;
    inFlight.current = true;
    setPending(kind);
    setError(null);
    try {
      const accepted = await (kind === "steer" ? onSteer(item.messageId) : onCancel(item.messageId));
      if (accepted === false) setError(kind === "steer" ? "Message was not steered. Try again." : "Message was not removed. Try again.");
    } catch {
      setError("Could not update the queue. Try again when connected.");
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  };

  return (
    <li className="group/queued min-w-0 rounded-md px-1 py-[var(--ds-vspace-1,5px)]" aria-busy={pending !== null}>
      <div className="flex min-w-0 items-center gap-x-2">
        <QueueIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-hover/queued:text-foreground group-focus-within/queued:text-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs" title={[item.text || preview, ...additions].join("\n")}>{preview}</span>
        {attachments > 0 && body && (
          <Tooltip>
            <TooltipTrigger render={<span tabIndex={0} className="flex shrink-0 items-center gap-x-1 text-muted-foreground text-xs" />} aria-label={additionLabel}>
              <PaperclipIcon className="size-3" aria-hidden="true" /><span aria-hidden="true">{attachments}</span>
            </TooltipTrigger>
            <TooltipPopup className="max-w-72 whitespace-pre-wrap">{additionLabel}</TooltipPopup>
          </Tooltip>
        )}
        <div className="flex shrink-0 items-center gap-x-1">
          <Tooltip>
            <TooltipTrigger render={<span className="inline-flex" />}>
              <Button size="xs" variant="ghost" disabled={locked} onClick={() => void act("steer")} aria-label="Steer queued message" title="Block further FigLink calls and send next after active calls finish">
                <ArrowUpIcon className="size-3.5" />Steer
              </Button>
            </TooltipTrigger>
            <TooltipPopup>Interrupt the current turn and send this queued message next.</TooltipPopup>
          </Tooltip>
          <IconButton size="icon-xs" label="Remove queued message" disabled={locked} onClick={() => void act("remove")}>
            <TrashIcon />
          </IconButton>
          <Menu>
            <MenuTrigger disabled={locked} render={<Button size="icon-xs" variant="ghost" disabled={locked} aria-label="Queued message actions" />}>
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem disabled={!canEdit || locked} onClick={onBeginEdit}><EditIcon />Edit message</MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>
      {children}
      {error && <p role="alert" className="m-0 mt-[var(--ds-vspace-1,5px)] text-destructive-foreground text-xs">{error}</p>}
    </li>
  );
}

/** Editor state lives above keyed rows, so dispatch cannot discard an open draft. */
export function QueuedMessages({ items, notice, disabled = false, onSteer, onCancel, onEdit }: QueuedMessagesProps): ReactElement | null {
  const [editor, setEditor] = useState<EditDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const currentItem = editor ? items.find((item) => item.messageId === editor.messageId) : undefined;
  const orphan = editor !== null && !currentItem;
  const stale = !!editor && !!currentItem && currentItem.text !== editor.original && !saving;

  const beginEdit = (item: QueueItem) => {
    if (disabled || editor) return;
    setEditError(null);
    setCopied(false);
    setEditor({ messageId: item.messageId, original: item.text, text: item.text, attachments: item.attachments ?? 0 });
  };

  const closeEdit = () => { if (!savingRef.current) { setEditor(null); setEditError(null); setCopied(false); } };
  const saveEdit = async () => {
    if (!editor || disabled || orphan || stale || savingRef.current || editor.text === editor.original || (!editor.text.trim() && editor.attachments === 0)) return;
    const submitted = editor;
    savingRef.current = true;
    setSaving(true);
    setEditError(null);
    try {
      const accepted = await onEdit(submitted.messageId, submitted.text, submitted.original);
      if (accepted) setEditor((current) => current?.messageId === submitted.messageId ? null : current);
      else setEditError("Changes were not saved. Your edit is kept.");
    } catch {
      setEditError("Changes were not saved. Your edit is kept. Try again when connected.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const copyEdit = async () => {
    if (!editor) return;
    try {
      await navigator.clipboard.writeText(editor.text);
      setCopied(true);
    } catch {
      editorRef.current?.focus();
      editorRef.current?.select();
      setEditError("Copy was unavailable. Select the text and copy it with your keyboard.");
    }
  };

  if (items.length === 0 && !notice && !editor) return null;

  const editForm = editor ? (
    <div className="mt-[var(--ds-vgap-related,10px)] flex min-w-0 flex-col gap-y-[var(--ds-vgap-related,10px)]">
      {orphan && <p role="status" className="m-0 text-muted-foreground text-xs">This message is no longer queued. Your edit is kept here.</p>}
      {stale && <p role="status" className="m-0 text-muted-foreground text-xs">This queued message changed. Copy your edit or cancel to load its latest text.</p>}
      <Textarea
        ref={editorRef}
        size="sm"
        rows={3}
        autoFocus={!orphan}
        readOnly={saving}
        aria-label={orphan ? "Saved edit draft" : "Edit queued message"}
        value={editor.text}
        className="min-w-0 [--ds-control-bg:var(--ds-bg)] [&_textarea]:max-h-32 [&_textarea]:resize-y"
        onChange={(event) => { setCopied(false); setEditor((current) => current ? { ...current, text: event.target.value } : current); }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !saving) { event.preventDefault(); closeEdit(); }
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !orphan && !stale) { event.preventDefault(); void saveEdit(); }
        }}
      />
      {editError && <p role="alert" className="m-0 text-destructive-foreground text-xs">{editError}</p>}
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-[var(--ds-vspace-1,5px)]">
        {(orphan || stale) && <Button size="xs" variant="ghost" onClick={() => void copyEdit()}><CopyIcon />{copied ? "Copied" : "Copy draft"}</Button>}
        <Button size="xs" variant="ghost" disabled={saving} onClick={closeEdit}>{orphan ? "Close" : "Cancel"}</Button>
        {!orphan && !stale && <Button size="xs" disabled={disabled || saving || editor.text === editor.original || (!editor.text.trim() && editor.attachments === 0)} onClick={() => void saveEdit()}>{saving ? "Saving…" : "Save"}</Button>}
      </div>
    </div>
  ) : undefined;

  return (
    <div className="flex min-w-0 flex-col gap-y-[var(--ds-vspace-1,5px)]">
      {(items.length > 0 || editor) && (
        <div className="min-w-0 rounded-lg border border-[var(--ds-overlay-border)] bg-[var(--ds-control-bg)] p-2" role="region" aria-label="Queued messages">
          <div className="max-h-[min(14rem,30vh)] min-w-0 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <ul className="m-0 flex min-w-0 list-none flex-col p-0" aria-label="Messages waiting to send">
              {items.map((item) => (
                <QueueRow
                  key={item.messageId}
                  item={item}
                  disabled={disabled || (saving && editor?.messageId === item.messageId)}
                  editing={editor?.messageId === item.messageId}
                  canEdit={editor === null}
                  onBeginEdit={() => beginEdit(item)}
                  onSteer={onSteer}
                  onCancel={onCancel}
                >
                  {editor?.messageId === item.messageId ? editForm : undefined}
                </QueueRow>
              ))}
            </ul>
            {orphan && editForm}
          </div>
        </div>
      )}
      {notice && <p role="status" className="m-0 text-muted-foreground text-xs">{notice}</p>}
    </div>
  );
}
