/** Keep recovery specific without exposing raw protocol errors in the preview. */
export function imagePreviewError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || "");
  if (/unknown message type.*chat\.attachment_preview/i.test(message)) return "Restart the Figlink host to enable saved-image previews.";
  if (/reconnect|connection closed|not connected|disconnected/i.test(message)) return "Reconnect to the Figlink host, then try again.";
  if (/timed out/i.test(message)) return "The host did not respond. Reconnect, then try again.";
  if (/missing or changed/i.test(message)) return "The saved image is missing or changed. Reattach it to preview it.";
  if (/not attached to this conversation|open this conversation/i.test(message)) return "Reopen this chat, then try the preview again.";
  if (/did not return an image preview/i.test(message)) return "The host returned an invalid preview. Restart the Figlink host and try again.";
  return "The image could not be loaded. Try again.";
}
