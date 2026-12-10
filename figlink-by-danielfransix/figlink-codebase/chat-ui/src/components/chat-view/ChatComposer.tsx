import { ArrowUpIcon, BoxSelectIcon, FileIcon, PaperclipIcon, SquareIcon, XIcon } from "@ds/ui/icons";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ClipboardEvent, DragEvent, KeyboardEvent, ReactElement } from "react";
import { Button } from "@ds/ui/button";
import { IconButton } from "@ds/ui/icon-button";
import {
  Composer,
  ComposerActionGroup,
  ComposerActions,
  ComposerInput,
  ComposerSubmit,
  getComposerText,
} from "@ds/ui/composer";
import type { ComposerTokenPart, ComposerValue } from "@ds/ui/composer";
import { Spinner } from "@ds/ui/spinner";
import { QuoteChip } from "./QuoteChip.tsx";
import type { DraftAttachment } from "@/host/store.ts";
import { InfoLabel } from "@/components/InfoLabel.tsx";
import { Popover, PopoverCreateHandle, PopoverDescription, PopoverPopup, PopoverTitle, PopoverTrigger } from "@ds/ui/popover";
import { cn } from "@ds/lib/utils";
import { ModelMenu } from "./ModelMenu.tsx";
import { QueuedMessages } from "./QueuedMessages.tsx";
import { composerSubmitMode, isMacPlatform } from "@/host/composer-keys.ts";
import type { QueueItem } from "@/host/protocol.ts";
import { ImageChip } from "./ImageChip.tsx";
import { CommentChip, CommentPicker } from "./CommentPicker.tsx";

const mac = isMacPlatform(typeof navigator === "undefined" ? undefined : navigator);

const toValue = (text: string): ComposerValue => (text ? [{ type: "text", text }] : []);

// In-memory only: navigating the picker must not erase an unsent draft. Stable
// conversation identity survives reattachment under a different socket alias.
const composerDrafts = new Map<string, ComposerValue>();
function rememberDraft(key: string | undefined, value: ComposerValue) {
  if (!key) return;
  composerDrafts.delete(key);
  composerDrafts.set(key, value);
  while (composerDrafts.size > 40) {
    const empty = [...composerDrafts].find(([candidate, draft]) => candidate !== key && !getComposerText(draft));
    if (!empty) break; // Never evict unsent text to meet a cache-size target.
    composerDrafts.delete(empty[0]);
  }
}

/** Files carried by a clipboard or drag payload (items first, then the files list). */
function filesFrom(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const out: File[] = [];
  if (dt.items) {
    for (const item of Array.from(dt.items)) {
      if (item.kind !== "file") continue;
      const f = item.getAsFile();
      if (f) out.push(f);
    }
  }
  if (out.length === 0 && dt.files) out.push(...Array.from(dt.files));
  return out;
}

function RemoveButton({ name, onRemove, className }: { name: string; onRemove: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label={`Remove ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        onRemove();
      }}
      className={cn("inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:text-foreground active:text-foreground", className)}
    >
      <XIcon className="size-3" />
    </button>
  );
}

const chipClass = "flex h-6 max-w-40 min-w-0 items-center gap-x-1 gap-y-[var(--ds-vspace-1)] rounded-md bg-[var(--ds-control-bg)] ps-1.5 pe-1 text-foreground text-xs";

/** One attachment inside the field: layer, image thumbnail, file or "+N more". */
function AttachmentChip({ d, onRemove }: { d: Exclude<DraftAttachment, { kind: "quote" }>; onRemove: () => void }): ReactElement {
  if (d.kind === "comment") return <CommentChip comment={d.thread} onRemove={onRemove} />;
  if (d.kind === "image") return <></>; // images live inline in the field as tokens
  if (d.kind === "node") {
    return (
      <div className={chipClass} title={`${d.name} (${d.nodeType.toLowerCase()})`}>
        <span className="min-w-0 truncate">{d.name}</span>
        <span className="shrink-0 text-[10px] opacity-60">{d.nodeType.toLowerCase()}</span>
        <RemoveButton name={d.name} onRemove={onRemove} />
      </div>
    );
  }
  if (d.kind === "more") {
    return (
      <div className={chipClass}>
        <span>{d.name}</span>
        <RemoveButton name={d.name} onRemove={onRemove} />
      </div>
    );
  }
  return (
    <div className={chipClass} title={d.path || d.name}>
      {d.status === "uploading" ? <Spinner className="size-3 shrink-0" /> : <FileIcon className="size-3 shrink-0 text-muted-foreground" />}
      <span className="min-w-0 truncate">{d.name}</span>
      <RemoveButton name={d.name} onRemove={onRemove} />
    </div>
  );
}

export function ChatComposer({
  selectionCount,
  selectionAttached,
  shortcutLabel,
  hasMessages,
  onAttachSelection,
  busy,
  queue,
  queueNotice,
  queueScope,
  draftScope,
  carryDraftFrom,
  onSteerQueued,
  onCancelQueued,
  onEditQueued,
  drafts,
  attachError,
  onSend,
  onAbort,
  onPickFiles,
  onAttachFile,
  onRemoveAttachment,
  connected = true,
  sendDisabled = false,
  modelControlsDisabled = sendDisabled,
  disabledReason,
  showSendError = true,
}: {
  selectionCount: number;
  selectionAttached: boolean;
  shortcutLabel: string;
  hasMessages: boolean;
  onAttachSelection: () => void;
  busy: boolean;
  queue: QueueItem[];
  queueNotice?: string;
  queueScope?: string;
  draftScope?: string;
  carryDraftFrom?: string;
  onSteerQueued: (messageId: string) => boolean | void | Promise<boolean | void>;
  onCancelQueued: (messageId: string) => boolean | void | Promise<boolean | void>;
  onEditQueued: (messageId: string, text: string, expectedText?: string) => Promise<boolean>;
  drafts: DraftAttachment[];
  attachError: string | null;
  onSend: (text: string, opts?: { steer?: boolean }) => boolean | void | Promise<boolean | void>;
  onAbort: () => void;
  onPickFiles: () => void;
  onAttachFile: (file: File) => void;
  onRemoveAttachment: (id: string) => void;
  connected?: boolean;
  sendDisabled?: boolean;
  modelControlsDisabled?: boolean;
  disabledReason?: string;
  showSendError?: boolean;
}): ReactElement {
  const selectionHelpId = useId();
  const [selectionHelp] = useState(PopoverCreateHandle);
  const canAttachSelection = connected && selectionCount > 0;
  const draftKey = draftScope || queueScope;
  const [value, setValue] = useState<ComposerValue>(() => (draftKey && composerDrafts.has(draftKey) ? composerDrafts.get(draftKey) : carryDraftFrom ? composerDrafts.get(carryDraftFrom) : undefined) || []);
  const draftIdentity = useRef<{ key: string | undefined; appliedCarry?: string }>({ key: draftKey });
  const valueRef = useRef(value);
  valueRef.current = value;
  useLayoutEffect(() => {
    const previous = draftIdentity.current;
    if (previous.key === draftKey && (!carryDraftFrom || previous.appliedCarry === carryDraftFrom)) return;
    if (previous.key !== draftKey) rememberDraft(previous.key, valueRef.current);
    // The store authorizes transfer only after creation succeeds. History
    // navigation restores that conversation's draft, including an empty one.
    const shouldCarry = !!carryDraftFrom && (!draftKey || !composerDrafts.has(draftKey));
    const next = shouldCarry && carryDraftFrom
      ? composerDrafts.get(carryDraftFrom) || []
      : draftKey ? composerDrafts.get(draftKey) || [] : [];
    if (shouldCarry && carryDraftFrom && carryDraftFrom !== draftKey) rememberDraft(carryDraftFrom, []);
    draftIdentity.current = { key: draftKey, appliedCarry: carryDraftFrom };
    valueRef.current = next;
    rememberDraft(draftKey, next);
    setValue(next);
  }, [draftKey, carryDraftFrom]);
  const changeValue = (next: ComposerValue) => {
    valueRef.current = next;
    rememberDraft(draftIdentity.current.key, next);
    setValue(next);
  };
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const sending = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const empty = getComposerText(value).trim().length === 0;
  const hasDrafts = drafts.some((d) => d.kind !== "more");
  const quotes = drafts.filter((d): d is Extract<DraftAttachment, { kind: "quote" }> => d.kind === "quote");
  const uploading = drafts.some((d) => d.kind === "file" && d.status === "uploading");

  // Images sit inline in the field as chips. Drafts own the data; tokens in the value mirror them:
  // a new image draft gets a token, a token the user deletes drops its draft, an orphan token is stripped.
  const knownImages = useRef(new Set<string>());
  const imageDrafts = drafts.filter((d): d is Extract<DraftAttachment, { kind: "image" }> => d.kind === "image");
  useEffect(() => {
    const ids = new Set(imageDrafts.map((d) => d.id));
    const tokenIds = new Set(value.flatMap((p) => (p.type !== "text" && p.kind === "image" ? [p.id] : [])));
    let next: ComposerValue = value;
    const added: ComposerTokenPart[] = [];
    for (const d of imageDrafts) {
      if (!knownImages.current.has(d.id)) {
        knownImages.current.add(d.id);
        if (!tokenIds.has(d.id)) added.push({ type: "mention", id: d.id, label: d.name, trigger: "", kind: "image", text: "" });
      } else if (!tokenIds.has(d.id)) {
        onRemoveAttachment(d.id); // the user deleted the chip from the text
      }
    }
    const stripped = next.some((p) => p.type !== "text" && p.kind === "image" && !ids.has(p.id));
    if (stripped) next = next.filter((p) => !(p.type !== "text" && p.kind === "image" && !ids.has(p.id)));
    if (added.length) next = [...next, ...added, { type: "text", text: " " }];
    if (next !== value) changeValue(next);
    for (const id of [...knownImages.current]) if (!ids.has(id)) knownImages.current.delete(id);
  });
  const renderToken = (token: ComposerTokenPart) => {
    if (token.kind !== "image") return undefined;
    const d = imageDrafts.find((x) => x.id === token.id);
    if (!d) return null;
    return <ImageChip src={`data:${d.mime};base64,${d.data}`} name={d.name} onRemove={() => onRemoveAttachment(d.id)} className="mx-0.5 inline-flex align-middle [--ds-control-bg:var(--ds-bg)]" />;
  };

  const submit = async (v: ComposerValue, steer = false) => {
    if (!connected || sendDisabled || sending.current) return;
    const submittedText = getComposerText(v);
    const submittedKey = draftIdentity.current.key;
    const text = getComposerText(v).trim();
    if (!text && !hasDrafts) return;
    if (uploading) return;
    sending.current = true;
    setSubmitting(true);
    setSendError(null);
    try {
      const accepted = await onSend(text, steer && busy ? { steer: true } : undefined);
      if (accepted === false) {
        setSendError("Message not sent. Your draft is still here. Reconnect or try again.");
        return;
      }
      // Do not discard text typed while the send request was being prepared.
      const saved = submittedKey ? composerDrafts.get(submittedKey) : undefined;
      if (saved && getComposerText(saved) === submittedText) rememberDraft(submittedKey, []);
      if (draftIdentity.current.key === submittedKey && getComposerText(valueRef.current) === submittedText) changeValue([]);
    } catch {
      setSendError("Message not sent. Your draft is still here. Try again when connected.");
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLElement>) => {
    if (!connected) return;
    const files = filesFrom(e.clipboardData);
    if (files.length === 0) return; // plain text: let the textarea handle it
    // Spreadsheets and rich text copy a text version next to an image; keep the text then.
    if (e.clipboardData.getData("text/plain")) return;
    e.preventDefault();
    for (const f of files) onAttachFile(f);
  };

  const hasFiles = (e: DragEvent<HTMLElement>) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const onDragEnter = (e: DragEvent<HTMLElement>) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (!connected) return;
    dragDepth.current += 1;
    setDragging(true);
  };
  const onDragOver = (e: DragEvent<HTMLElement>) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = connected ? "copy" : "none";
  };
  const onDragLeave = (e: DragEvent<HTMLElement>) => {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDrop = (e: DragEvent<HTMLElement>) => {
    dragDepth.current = 0;
    setDragging(false);
    const files = filesFrom(e.dataTransfer);
    if (files.length === 0) return;
    e.preventDefault();
    if (!connected) return;
    for (const f of files) onAttachFile(f);
  };

  return (
    <div className="flex flex-col gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)] bg-background px-[var(--ds-inset,16px)] py-[var(--ds-inset-block,20px)]">
      <QueuedMessages key={queueScope} items={queue} notice={queueNotice} disabled={!connected || modelControlsDisabled} onSteer={onSteerQueued} onCancel={onCancelQueued} onEdit={onEditQueued} />
      <div
        className="relative"
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <Composer
          value={value}
          onValueChange={changeValue}
          onSubmit={submit}
          onPaste={onPaste}
          allowEmpty={hasDrafts}
          submitOnEnter="always"
          submitDisabled={!connected || sendDisabled || uploading || submitting}
          className="[--composer-max-rows:6] [--composer-padding:var(--ds-gap-related,8px)]"
        >
          {drafts.some((d) => d.kind !== "image") && (
            <div className="flex flex-wrap items-center gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)] px-2 pt-[var(--ds-vspace-2)] [--ds-control-bg:var(--ds-bg)]" aria-label="Attachments">
              {drafts.map((d) => d.kind === "quote" ? null : (
                <AttachmentChip key={d.id} d={d} onRemove={() => onRemoveAttachment(d.id)} />
              ))}
              {quotes.length > 0 && <QuoteChip quotes={quotes} onRemove={() => quotes.forEach((q) => onRemoveAttachment(q.id))} />}
            </div>
          )}
          <ComposerInput
            renderToken={renderToken}
            className="py-2 leading-normal"
            placeholder={!connected ? "Keep writing. Reconnect to send." : sendDisabled ? "Keep writing. Your draft is kept." : busy ? "Write the next message…" : "Ask the agent…"}
            aria-label="Message"
            onKeyDown={(e: KeyboardEvent<HTMLElement>) => {
              // Ctrl+Enter (Cmd+Enter on Mac) sends and steers; plain Enter and Shift+Enter keep the editor's behaviour.
              if (composerSubmitMode(e.nativeEvent, mac) !== "steer") return;
              e.preventDefault();
              if (!empty || hasDrafts) void submit(value, true);
            }}
          />
          <ComposerActions className="mt-[var(--ds-vspace-2)]">
            <ComposerActionGroup className="min-w-0 flex-nowrap">
              <ModelMenu hasMessages={hasMessages} disabled={!connected || modelControlsDisabled || submitting} agentSwitchDisabled={busy} />
            </ComposerActionGroup>
            <ComposerActionGroup align="end" className="flex-nowrap">
              <CommentPicker disabled={!connected} />
              <IconButton label="Attach file" disabled={!connected} onClick={onPickFiles}>
                <PaperclipIcon />
              </IconButton>
              <Popover handle={selectionHelp}>
                <PopoverTrigger
                  handle={selectionHelp}
                  id={selectionHelpId}
                  openOnHover
                  delay={200}
                  closeDelay={150}
                  render={<Button size="sm" variant="ghost" className="px-1.5" />}
                  aria-label={canAttachSelection
                    ? `Attach selection${shortcutLabel ? ` (${shortcutLabel})` : ""}`
                    : "Attach selection help"}
                  aria-keyshortcuts="ArrowUp"
                  onClick={(event) => {
                    if (!canAttachSelection) return;
                    event.preventBaseUIHandler();
                    selectionHelp.close();
                    onAttachSelection();
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp") return;
                    event.preventDefault();
                    selectionHelp.open(selectionHelpId);
                  }}
                >
                  <BoxSelectIcon />
                  {selectionCount > 0 && <span className="text-xs tabular-nums">{selectionCount}</span>}
                </PopoverTrigger>
                <PopoverPopup side="top" align="end" inset="compact">
                  <div className="flex flex-col gap-y-[var(--ds-vspace-1)]">
                    <PopoverTitle className="text-xs">
                      <InfoLabel label="Attach selection">Change the shortcut with the gear icon at the top.</InfoLabel>
                    </PopoverTitle>
                    {(!canAttachSelection || shortcutLabel) && (
                      <PopoverDescription className="text-xs">
                        {!connected ? "Reconnect to attach layers." : !canAttachSelection ? (
                          shortcutLabel ? <>Select a layer, then press <kbd className="font-sans">{shortcutLabel}</kbd> to attach it.</> : "Select a layer in Figma to attach it."
                        ) : <>Press <kbd className="font-sans">{shortcutLabel}</kbd> to attach the selection.</>}
                      </PopoverDescription>
                    )}
                  </div>
                </PopoverPopup>
              </Popover>
              {connected && busy && empty && !hasDrafts ? (
                <Button type="button" size="icon-sm" variant="secondary" aria-label="Stop" onClick={onAbort}>
                  <SquareIcon className="fill-current" />
                </Button>
              ) : (
                <ComposerSubmit disabled={!connected || sendDisabled || uploading || submitting ? true : undefined} render={<Button size="icon-sm" aria-label={busy ? "Queue message" : "Send message"} title={disabledReason || (busy ? "Queue message (Enter). Steer now: " + (mac ? "Cmd" : "Ctrl") + "+Enter" : "Send message")} />}>
                  {submitting ? <Spinner /> : <ArrowUpIcon />}
                </ComposerSubmit>
              )}
            </ComposerActionGroup>
          </ComposerActions>
        </Composer>
        {dragging && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-secondary font-medium text-foreground text-sm">
            Drop files to attach
          </div>
        )}
      </div>
      {connected && sendDisabled && disabledReason ? (
        <p className="m-0 text-muted-foreground text-xs" role="status">{disabledReason}</p>
      ) : uploading ? (
        <p className="m-0 text-muted-foreground text-xs" role="status">Uploading attachments. You can send when they finish.</p>
      ) : null}
      {connected && selectionCount > 0 && !selectionAttached && shortcutLabel && (
        <p className="m-0 truncate text-muted-foreground text-xs leading-normal">
          {selectionCount} {selectionCount === 1 ? "layer" : "layers"} selected. Press {shortcutLabel} to attach.
        </p>
      )}
      {attachError && (
        <p role="alert" className="m-0 text-destructive-foreground text-xs leading-normal">
          {attachError}
        </p>
      )}
      {showSendError && sendError && connected && <p role="alert" className="m-0 text-destructive-foreground text-xs leading-normal">{sendError}</p>}
    </div>
  );
}
