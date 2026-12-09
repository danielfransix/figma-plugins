// Composition root. Owned by the 2A-setup chunk. Keep it small: the three screens live in their own folders.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ChatView } from "@/components/chat-view";
import { PromptStack } from "@/components/prompts";
import { SetupPanel } from "@/components/setup";
import { ConnectionCard } from "@/components/setup/SetupPanel.tsx";
import { chatActions, useStore } from "@/host/useStore.ts";
import { getChatStore } from "@/host/store.ts";
import { Button } from "@ds/ui/button";

export function App() {
  const settingsLoaded = useStore((s) => s.settingsLoaded);
  const placement = useStore((s) => s.settings.placement);
  const chatId = useStore((s) => s.activeChat?.chatId ?? null);
  const hasChat = chatId !== null;
  const [setupOpen, setSetupOpen] = useState(false);
  const hostStatusTarget = document.getElementById("figlink-host-status");

  useEffect(() => { if (chatId) setSetupOpen(false); }, [chatId]);

  useEffect(() => {
    const actions = chatActions();
    void actions.start();
  }, []);

  useEffect(() => {
    if (!settingsLoaded || placement !== "builtin") return;
    // External agents use the link server, not this host. Pair only a remembered
    // built-in connection; editing/submitting a token handles its own request.
    if (getChatStore().getState().settings.token.trim()) void chatActions().connect();
  }, [settingsLoaded, placement]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {hasChat && (
        <div hidden={setupOpen} className="flex min-h-0 flex-1 flex-col">
          <ChatView promptSlot={<PromptStack />} onOpenSetup={() => setSetupOpen(true)} />
        </div>
      )}
      {(!hasChat || setupOpen) && (
        <div className="flex min-h-0 flex-1 flex-col">
          {hasChat && (
            <div className="shrink-0 px-[var(--ds-inset,16px)] py-2">
              <Button size="sm" variant="ghost" onClick={() => setSetupOpen(false)}>Return to chat</Button>
            </div>
          )}
          <SetupPanel />
        </div>
      )}
      {hostStatusTarget && createPortal(
        <ConnectionCard presentation="status" />,
        hostStatusTarget,
      )}
    </div>
  );
}
