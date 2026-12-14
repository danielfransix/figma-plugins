import { outlinedChipClassName } from "@ds/ui/badge";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { ImageIcon, XIcon } from "@ds/ui/icons";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "@ds/ui/dialog";
import { Popover, PopoverPopup, PopoverTrigger } from "@ds/ui/popover";
import { cn } from "@ds/lib/utils";
import { Spinner } from "@ds/ui/spinner";
import { Button } from "@ds/ui/button";
import { imagePreviewError } from "./image-preview.ts";

/** Inline chip for an image: hover previews it, click opens it large in a dialog. Pass onRemove in the composer. */
export function ImageChip({ src, loadSrc, name, onRemove, className }: { src?: string; loadSrc?: () => Promise<string>; name: string; onRemove?: () => void; className?: string }): ReactElement {
  const [open, setOpen] = useState(false);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loading = useRef<Promise<void> | null>(null);
  const previewSrc = src || loadedSrc;
  const load = () => {
    if (previewSrc || loading.current || !loadSrc) return;
    setError(null);
    loading.current = Promise.resolve().then(loadSrc).then(setLoadedSrc, reason => setError(imagePreviewError(reason))).finally(() => { loading.current = null; });
  };
  const retry = () => {
    setError(null);
    if (previewSrc) setAttempt(value => value + 1);
    else load();
  };
  const preview = (large = false) => (
    <div className={cn("flex min-w-0 items-center justify-center", large ? "min-h-[min(18rem,55vh)] w-full" : "min-h-36 w-56 max-w-full")}>
      {previewSrc && !error ? (
        <img key={attempt} src={previewSrc} alt={name} onError={() => setError("This image could not be displayed. The saved file may use an unsupported image format.")}
          className={large ? "block max-h-[65vh] w-full object-contain" : "block max-h-48 w-auto max-w-full object-contain"} />
      ) : (
        <div className="flex max-w-80 flex-col items-center gap-3 px-3 py-4 text-center text-xs text-muted-foreground" role="status" aria-live="polite">
          {error || !loadSrc ? <>
            <ImageIcon aria-hidden="true" className="size-5" />
            <span className="font-medium text-foreground">Preview unavailable</span>
            <span>{error || "This message has no saved image data. Reattach the image to preview it."}</span>
            {(loadSrc || previewSrc) && <Button type="button" size="xs" variant="secondary" onClick={retry}>Retry</Button>}
          </> : <><Spinner className="size-4" /><span>Loading preview…</span></>}
        </div>
      )}
    </div>
  );
  return (
    <>
      <Popover open={hoverOpen && !open} onOpenChange={next => { setHoverOpen(next); if (next) load(); }}>
        <span
          onMouseEnter={load}
          onFocusCapture={load}
          className={cn(outlinedChipClassName, "inline-flex h-6 max-w-40 min-w-0 items-center gap-x-1 rounded-md ps-1.5 text-foreground text-xs hover:bg-[var(--ds-control-hover)]", onRemove ? "pe-1" : "pe-1.5", className)}
        >
          <PopoverTrigger openOnHover delay={200} closeDelay={150} render={<button type="button" />} onClick={event => { event.preventDefault(); load(); setHoverOpen(false); setOpen(true); }} aria-label={`Open ${name}`} className="flex min-w-0 cursor-pointer items-center gap-x-1 rounded-sm text-start outline-none focus-visible:outline-2 focus-visible:outline-[var(--ds-focus)]">
            <ImageIcon className="size-3 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate">{name}</span>
          </PopoverTrigger>
          {onRemove && (
            <button type="button" aria-label={`Remove ${name}`} onClick={onRemove} className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:text-foreground active:text-foreground">
              <XIcon className="size-3" />
            </button>
          )}
        </span>
        <PopoverPopup side="top" align="start" inset="compact" className="w-fit max-w-[min(18rem,calc(100vw-2rem))]">
          {preview()}
        </PopoverPopup>
      </Popover>
      <Dialog open={open} onOpenChange={next => { setOpen(next); setHoverOpen(false); }}>
        <DialogPopup className="max-w-3xl overflow-hidden p-4" bottomStickOnMobile={false} closeProps={{ render: <Button type="button" size="icon-xs" variant="ghost" /> }}>
          <DialogTitle className="min-w-0 truncate pe-8 text-sm font-medium leading-6">{name}</DialogTitle>
          <DialogDescription className="sr-only">Image preview</DialogDescription>
          <div className="mt-3 min-h-0 overflow-auto">{preview(true)}</div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
