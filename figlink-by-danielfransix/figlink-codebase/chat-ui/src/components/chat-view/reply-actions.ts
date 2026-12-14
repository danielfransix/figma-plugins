export type ReplyClipboardEnvironment = {
  navigator?: { clipboard?: { writeText(text: string): Promise<void> } };
  document?: Document;
};

/** Keep the raw reply, including its Markdown, on the clipboard. */
export async function copyReplyText(text: string, environment?: ReplyClipboardEnvironment): Promise<boolean> {
  const clipboardNavigator = environment ? environment.navigator : typeof navigator === "undefined" ? undefined : navigator;
  const clipboardDocument = environment ? environment.document : typeof document === "undefined" ? undefined : document;
  try {
    if (clipboardNavigator?.clipboard?.writeText) {
      await clipboardNavigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Figma's iframe may deny the async clipboard API while allowing a user-
    // initiated native copy command. Confirm that fallback's actual result.
  }
  if (!clipboardDocument?.body || typeof clipboardDocument.execCommand !== "function") return false;
  let textarea: HTMLTextAreaElement | undefined;
  let previousFocus: Element | null = null;
  let selection: Selection | null | undefined;
  let inputSelection: { start: number | null; end: number | null; direction: "forward" | "backward" | "none" | null } | undefined;
  const ranges: Range[] = [];
  try {
    previousFocus = clipboardDocument.activeElement;
    selection = clipboardDocument.getSelection?.();
    if (previousFocus && "selectionStart" in previousFocus && "selectionEnd" in previousFocus) {
      const input = previousFocus as HTMLInputElement;
      inputSelection = { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection };
    }
    for (let index = 0; selection && index < selection.rangeCount; index++) ranges.push(selection.getRangeAt(index).cloneRange());
    textarea = clipboardDocument.createElement("textarea");
    textarea.value = text;
    textarea.readOnly = true;
    textarea.tabIndex = -1;
    textarea.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none";
    clipboardDocument.body.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    return clipboardDocument.execCommand("copy") === true;
  } catch {
    return false;
  } finally {
    try {
      textarea?.remove();
      if (previousFocus && "focus" in previousFocus) (previousFocus as HTMLElement).focus({ preventScroll: true });
      if (previousFocus?.isConnected && inputSelection?.start != null && inputSelection.end != null && "setSelectionRange" in previousFocus) {
        (previousFocus as HTMLInputElement).setSelectionRange(inputSelection.start, inputSelection.end, inputSelection.direction || undefined);
      }
      if (selection) {
        selection.removeAllRanges();
        for (const range of ranges) selection.addRange(range);
      }
    } catch {
      // Selection may have been removed with its message during the copy.
    }
  }
}

export function formatReplyTimestamp(value?: string | number): { dateTime: string; label: string; title: string } | null {
  if (value === undefined || value === "" || typeof value === "string" && !value.trim()) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return {
    dateTime: date.toISOString(),
    label: new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date),
    title: new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date),
  };
}
