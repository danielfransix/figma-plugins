import { useState } from "react";
import type { ReactElement } from "react";
import { ImageIcon, XIcon } from "@ds/ui/icons";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "@ds/ui/dialog";
import { Popover, PopoverPopup, PopoverTrigger } from "@ds/ui/popover";
import { cn } from "@ds/lib/utils";

/** Inline chip for an image: hover previews it, click opens it large in a dialog. Pass onRemove in the composer. */
export function ImageChip({ src, name, onRemove, className }: { src: string; name: string; onRemove?: () => void; className?: string }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Popover>
        <PopoverTrigger
          openOnHover
          delay={200}
          closeDelay={150}
          render={<div className={cn("flex h-6 max-w-40 min-w-0 items-center gap-x-1 rounded-md bg-[var(--ds-control-bg)] ps-1.5 text-foreground text-xs hover:bg-[var(--ds-control-hover)]", onRemove ? "pe-1" : "pe-1.5", className)} />}
        >
          <button type="button" onClick={() => setOpen(true)} aria-label={`Open ${name}`} className="flex min-w-0 cursor-pointer items-center gap-x-1 rounded-sm text-start outline-none focus-visible:outline-2 focus-visible:outline-[var(--ds-focus)]">
            <ImageIcon className="size-3 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate">{name}</span>
          </button>
          {onRemove && (
            <button type="button" aria-label={`Remove ${name}`} onClick={onRemove} className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:text-foreground active:text-foreground">
              <XIcon className="size-3" />
            </button>
          )}
        </PopoverTrigger>
        <PopoverPopup side="top" align="start" className="w-fit max-w-72">
          <img src={src} alt={name} className="block max-h-48 w-auto max-w-64 rounded-md object-contain" />
        </PopoverPopup>
      </Popover>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-3xl" bottomStickOnMobile={false}>
          <DialogTitle className="sr-only">{name}</DialogTitle>
          <DialogDescription className="sr-only">Image preview</DialogDescription>
          <img src={src} alt={name} className="block max-h-[80vh] w-full rounded-2xl object-contain" />
        </DialogPopup>
      </Dialog>
    </>
  );
}
