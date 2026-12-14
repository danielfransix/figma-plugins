import { outlinedChipClassName } from "@ds/ui/badge";
import { QuotesIcon } from "@ds/ui/icons";
import type { ReactElement } from "react";
import { Avatar, AvatarFallback } from "@ds/ui/avatar";
import { Popover, PopoverPopup, PopoverTrigger } from "@ds/ui/popover";
import { XIcon } from "@ds/ui/icons";
import { chipLabel } from "@/host/quote.ts";
import type { DraftAttachment } from "@/host/store.ts";

type Quote = Extract<DraftAttachment, { kind: "quote" }>;

/** One chip for all quoted selections ("2 selections"); hover shows the text, x removes them all. */
export function QuoteChip({ quotes, onRemove }: { quotes: Quote[]; onRemove: () => void }): ReactElement {
  const label = chipLabel(quotes.length);
  return (
    <div className={`${outlinedChipClassName} flex h-6 max-w-40 min-w-0 items-center gap-x-1 gap-y-[var(--ds-vspace-1)] rounded-md ps-1.5 pe-1 text-foreground text-xs`}>
      <Popover>
        <PopoverTrigger openOnHover delay={150} className="group flex min-w-0 cursor-pointer items-center gap-x-1 gap-y-[var(--ds-vspace-1)] rounded-sm px-0.5 py-0.5" aria-label={`${label} quoted from the chat`}>
          <QuotesIcon className="size-3 shrink-0 text-muted-foreground group-hover:text-foreground" weight="fill" />
          <span className="min-w-0 truncate">{label}</span>
        </PopoverTrigger>
        <PopoverPopup side="top" align="start" className="max-w-72">
          {/* Same flat layout as a Figma comment thread: header, then one avatar row per quote. */}
          <div className="flex max-h-60 w-64 max-w-64 flex-col gap-x-2 gap-y-[var(--ds-vspace-3,12px)] overflow-y-auto text-xs">
            <div className="font-semibold">{quotes.length > 1 ? `Quoted selections (${quotes.length})` : "Quoted selection"}</div>
            {quotes.map((q) => {
              const who = q.speaker === "user" ? "You" : "Agent";
              return (
                <div key={q.id} className="flex min-w-0 items-start gap-x-2">
                  <Avatar className="size-6 shrink-0"><AvatarFallback>{who.slice(0, 1)}</AvatarFallback></Avatar>
                  <div className="flex min-w-0 flex-col">
                    <span className="font-medium">{who}</span>
                    <p className="m-0 whitespace-pre-wrap break-words leading-relaxed">{q.text}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </PopoverPopup>
      </Popover>
      <button
        type="button"
        aria-label={`Remove ${label}`}
        onClick={(e) => { e.stopPropagation(); onRemove(); }}
        className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:text-foreground active:text-foreground"
      >
        <XIcon className="size-3" />
      </button>
    </div>
  );
}
