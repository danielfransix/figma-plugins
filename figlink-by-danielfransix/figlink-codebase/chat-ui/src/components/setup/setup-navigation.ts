/** Opening the same chat preserves its ID, so navigation follows the confirmed
 * start/resume result rather than an active-chat identity change. */
export async function openChatFromSetup(
  startChat: () => Promise<boolean>,
  onChatReady?: () => void,
): Promise<boolean> {
  const started = await startChat();
  if (started) onChatReady?.();
  return started;
}
