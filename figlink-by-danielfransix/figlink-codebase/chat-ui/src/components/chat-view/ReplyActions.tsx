import { useEffect, useRef, useState } from "react";
import { GitForkIcon } from "@phosphor-icons/react";
import { CheckIcon, CopyIcon } from "@ds/ui/icons";
import { Button } from "@ds/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@ds/ui/tooltip";
import { copyReplyText, formatReplyTimestamp } from "./reply-actions.ts";

export type ReplyActionsProps = {
  timestamp?: string | number;
  text: string;
  onFork?: () => void;
  forking?: boolean;
  disabled?: boolean;
  forkDisabledReason?: string;
};

/** The parent reply owns hover visibility; keyboard focus also reveals the row. */
export function ReplyActions({ timestamp, text, onFork, forking = false, disabled = false, forkDisabledReason }: ReplyActionsProps) {
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const copyRequest = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; copyRequest.current++; clearTimeout(timer.current); };
  }, []);
  useEffect(() => { copyRequest.current++; setCopyState("idle"); clearTimeout(timer.current); }, [text]);
  const time = formatReplyTimestamp(timestamp);
  const copyLabel = copyState === "copied" ? "Copied" : copyState === "failed" ? "Copy failed. Try again" : "Copy reply";
  const copy = async () => {
    clearTimeout(timer.current);
    const request = ++copyRequest.current;
    setCopyState("copying");
    const copied = await copyReplyText(text);
    if (!mounted.current || request !== copyRequest.current) return;
    setCopyState(copied ? "copied" : "failed");
    timer.current = setTimeout(() => setCopyState("idle"), 2500);
  };
  return (
    <div
      data-reply-actions=""
      className="pointer-events-none mt-[var(--ds-vspace-2)] flex h-7 min-w-0 items-center gap-2 whitespace-nowrap text-muted-foreground opacity-0"
    >
      {time ? <time dateTime={time.dateTime} title={time.title} className="inline-flex h-7 min-w-0 items-center truncate text-[10px] leading-none tabular-nums">{time.label}</time> : null}
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-xs" className="size-7 sm:size-7" />} aria-label={copyLabel} disabled={disabled || !text || copyState === "copying"} onClick={() => void copy()}>
          {copyState === "copied" ? <CheckIcon aria-hidden="true" className="size-3.5" /> : <CopyIcon aria-hidden="true" className="size-3.5" />}
        </TooltipTrigger>
        <TooltipPopup>{copyLabel}</TooltipPopup>
      </Tooltip>
      {onFork ? <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-xs" loading={forking} className="size-7 sm:size-7 aria-disabled:pointer-events-auto" />} aria-label={forking ? "Forking reply" : forkDisabledReason ? `Fork unavailable: ${forkDisabledReason}` : "Fork from this reply"} aria-disabled={!!forkDisabledReason || undefined} disabled={disabled || forking} onClick={() => { if (!forkDisabledReason) onFork(); }}>
          <GitForkIcon aria-hidden="true" className="size-3.5" />
        </TooltipTrigger>
        <TooltipPopup>{forking ? "Forking…" : forkDisabledReason || "Fork from this reply"}</TooltipPopup>
      </Tooltip> : null}
      {copyState === "failed" ? <span className="min-w-0 truncate text-[10px] text-destructive-foreground">Copy failed</span> : null}
      <span role="status" className="sr-only">{copyState === "copied" ? "Reply copied" : copyState === "failed" ? "Could not copy reply. Try again." : ""}</span>
    </div>
  );
}
