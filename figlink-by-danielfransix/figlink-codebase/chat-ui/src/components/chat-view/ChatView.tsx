import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { attachSelectionNow, useAttachShortcut, useAttachShortcutLabel } from "@/components/shortcut/useShortcut.ts";
import { chatActions, useStore } from "@/host/useStore.ts";
import { ChatComposer } from "./ChatComposer.tsx";
import { Header } from "./Header.tsx";
import { MessageList } from "./MessageList.tsx";
import { QuoteButton } from "./QuoteButton.tsx";
import { Button } from "@ds/ui/button";
import { Input } from "@ds/ui/input";
import { Spinner } from "@ds/ui/spinner";
import { Label } from "@ds/ui/label";

export function ChatView({ promptSlot, onOpenSetup }: { promptSlot?: ReactNode; onOpenSetup?: () => void }) {
  const chat = useStore((s) => s.activeChat);
  const selectionCount = useStore((s) => s.selection.nodes.length);
  const folder = useStore((s) => s.settings.folder);
  const drafts = useStore((s) => s.draftAttachments);
  const attachError = useStore((s) => s.attachError);
  const lastError = useStore((s) => s.lastError);
  const hasPrompts = useStore((s) => s.permissionRequests.some((request) => request.chatId === s.activeChat?.chatId) || s.questionRequests.some((request) => request.chatId === s.activeChat?.chatId));
  const connection = useStore((s) => s.connection);
  const connected = connection === "connected";
  const connectionError = useStore((s) => s.connectionError);
  const savedToken = useStore((s) => s.settings.token);
  const [token, setToken] = useState(savedToken);
  const tokenId = useId();
  const claudeLoaded = useStore((s) => s.models.claude.length > 0);
  const codexLoaded = useStore((s) => s.models.codex.length > 0);
  const { label: shortcutLabel } = useAttachShortcutLabel();
  const actions = chatActions();

  const attachSelection = () => { if (connected) attachSelectionNow(); };
  useAttachShortcut(attachSelection);
  useEffect(() => setToken(savedToken), [savedToken]);

  // The model menu lists both agents; load whatever is missing.
  useEffect(() => {
    if (!connected) return;
    if (!claudeLoaded) void actions.listModels("claude");
    if (!codexLoaded) void actions.listModels("codex");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, claudeLoaded, codexLoaded]);

  if (!chat) return null;
  const busy = !chat.resumeError && !chat.starting && (chat.state === "busy" || chat.preparing);
  const modelControlsDisabled = chat.starting || !!chat.resumeError;
  const sendDisabled = modelControlsDisabled || !!chat.pendingSwitch;
  const disabledReason = chat.resumeError ? "Retry this chat or start a new chat to send. Your draft is kept." : chat.starting ? "Preparing the chat. Your draft is kept." : chat.pendingSwitch ? "A model switch is pending. Your draft is kept until it completes or is cancelled." : undefined;
  const visibleError = lastError && lastError !== chat.resumeError && lastError !== connectionError &&
    !chat.messages.some((message) => (message.kind === "error" || message.kind === "notice") && message.text === lastError) ? lastError : null;
  const selectionAttached = drafts.some((d) => d.kind === "node" || d.kind === "more");
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background text-foreground">
      <Header
        chat={chat}
        folder={folder}
        onNewChat={() => void actions.newChat()}
        connected={connected}
        onOpenSetup={onOpenSetup}
      />
      {!connected && (
        <section className="ds-section flex shrink-0 flex-col gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)]" aria-label="Host connection">
          <div className="flex items-center justify-between gap-x-3 gap-y-[var(--ds-vspace-3)]">
            <p className="m-0 min-w-0 text-xs leading-relaxed" role="status">
              {connection === "connecting" ? <span className="inline-flex items-center gap-x-2"><Spinner className="size-3 shrink-0" />Reconnecting to the host…</span> : connection === "auth-failed" ? "Pair again to continue this chat." : "Connection lost. Reconnect to continue."}
              <span className="block text-muted-foreground">Your conversation and draft remain here.</span>
            </p>
            {connection !== "auth-failed" && (
              <Button size="sm" variant="secondary" disabled={connection === "connecting"} onClick={() => void actions.connect()}>
                {connection === "connecting" ? "Reconnecting…" : "Reconnect"}
              </Button>
            )}
          </div>
          {connection === "auth-failed" && (
            <form className="flex flex-col gap-x-1 gap-y-[var(--ds-vspace-1)]" onSubmit={(event) => { event.preventDefault(); if (token.trim()) void actions.connect(undefined, token.trim()); }}>
              <Label htmlFor={tokenId} className="sr-only">Pairing token</Label>
              <div className="flex items-start gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)]">
                <Input id={tokenId} className="min-w-0 flex-1" size="sm" type="password" autoComplete="off" placeholder="Pairing token" value={token} onChange={(event) => setToken(event.target.value)} />
                <Button size="sm" type="submit" disabled={!token.trim()}>Reconnect</Button>
              </div>
            </form>
          )}
          {connectionError && connection !== "connecting" && connection !== "auth-failed" && !/^(connection closed|disconnected)$/i.test(connectionError.trim()) && (
            <p role="alert" className="m-0 text-destructive-foreground text-xs">{connectionError}</p>
          )}
        </section>
      )}
      {connected && chat.resumeError && !chat.recoveryRequired && (
        <section className="ds-section flex shrink-0 items-start justify-between gap-x-3 gap-y-[var(--ds-vspace-3)]" aria-label="Restore chat">
          <p className="m-0 min-w-0 text-xs leading-relaxed" role="alert">{chat.resumeError}<span className="block text-muted-foreground">Retry to continue, or start a new chat. Your draft is kept.</span></p>
          <Button size="sm" variant="secondary" className="shrink-0" onClick={() => void actions.retryChat()}>Retry chat</Button>
        </section>
      )}
      {connected && visibleError && <p role="alert" className="ds-section m-0 shrink-0 text-destructive-foreground text-xs leading-relaxed">{visibleError}</p>}
      {connected && chat.recoveryRequired && (
        <section className="ds-section flex shrink-0 flex-col gap-y-[var(--ds-vgap-related,10px)]" aria-label="Review interrupted work">
          <p role="alert" className="m-0 text-xs">{chat.resumeError}<span className="block text-muted-foreground">{chat.nativeHistoryUnavailable ? "Start a new chat. This native session's history cannot be restored here." : "Review what happened in your workspace. Continuing discards unfinished queued work; it does not run those messages again."}</span></p>
          <div className="flex flex-wrap justify-end gap-x-2 gap-y-[var(--ds-vspace-1,5px)]">
            <Button size="sm" variant="ghost" onClick={() => void actions.newChat()}>New chat</Button>
            {!chat.nativeHistoryUnavailable && <Button size="sm" disabled={chat.recovering} onClick={() => void actions.recoverChat()}>{chat.recovering ? "Continuing…" : "I reviewed the outcome"}</Button>}
          </div>
        </section>
      )}
      {chat.pendingSwitch && (
        <section className="ds-section flex shrink-0 items-start justify-between gap-x-3" aria-label="Pending model switch">
          <p className="m-0 min-w-0 text-xs" role="status">Model switch pending.<span className="block text-muted-foreground">Your draft is kept until the switch completes or is cancelled.</span></p>
          <Button size="sm" variant="ghost" disabled={!connected || chat.starting || chat.recoveryRequired || chat.cancellingSwitch} onClick={() => void actions.cancelSwitch()}>{chat.cancellingSwitch ? "Cancelling…" : "Cancel switch"}</Button>
        </section>
      )}
      <MessageList messages={chat.messages} busy={busy} />
      <QuoteButton />
      {promptSlot && hasPrompts ? <div role="region" aria-label="Agent requests" className="flex min-h-0 max-h-[40%] flex-col overflow-y-auto">{promptSlot}</div> : null}
      <ChatComposer
        draftScope={chat.draftScope || chat.conversationId || chat.chatId}
        carryDraftFrom={chat.carryDraftFrom}
        selectionCount={selectionCount}
        selectionAttached={selectionAttached}
        shortcutLabel={shortcutLabel}
        hasMessages={chat.messages.some((m) => m.kind === "user" || m.kind === "assistant")}
        onAttachSelection={attachSelection}
        busy={busy}
        queue={chat.queue}
        queueNotice={chat.queueNotice}
        queueScope={chat.chatId}
        onSteerQueued={(id) => actions.steerQueued(id)}
        onCancelQueued={(id) => actions.cancelQueued(id)}
        onEditQueued={(id, text, expectedText) => actions.editQueued(id, text, expectedText)}
        drafts={drafts}
        attachError={attachError}
        onPickFiles={() => void actions.pickFiles()}
        onAttachFile={(f) => void actions.attachPastedFile(f)}
        onRemoveAttachment={(id) => actions.removeAttachment(id)}
        onSend={(t, opts) => actions.send(t, opts)}
        onAbort={() => void actions.abort()}
        connected={connected}
        sendDisabled={sendDisabled}
        modelControlsDisabled={modelControlsDisabled}
        disabledReason={disabledReason}
        showSendError={!visibleError}
      />
    </div>
  );
}
