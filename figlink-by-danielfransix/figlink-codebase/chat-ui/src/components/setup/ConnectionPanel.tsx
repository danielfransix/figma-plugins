import { useId } from "react";
import { Button } from "@ds/ui/button";
import { Input } from "@ds/ui/input";
import { Label } from "@ds/ui/label";
import { DisclosureSummary } from "@ds/ui/disclosure";
import { InfoTip } from "@ds/ui/info-tip";
import type { ConnectionStatus } from "@/host/client.ts";

export type ConnectionPanelProps = {
  presentation?: "setup" | "status";
  connection: ConnectionStatus;
  error: string | null;
  hostVersion: string | null;
  figmaToken?: "unknown" | "present" | "missing";
  token: string;
  onTokenChange: (token: string) => void;
  onConnect: () => void;
  onDisconnect: () => void;
};

/** Presentation shared by the live setup flow and its isolated theme stories. */
export function ConnectionPanel({ presentation = "setup", connection, error, hostVersion, figmaToken = "unknown", token, onTokenChange, onConnect, onDisconnect }: ConnectionPanelProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const tokenId = `${id}-token`;
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const connected = connection === "connected";
  const connecting = connection === "connecting";
  // A closed local socket is the ordinary disconnected state, not a second error.
  const actionableError = connecting || connected ? null
    : connection === "auth-failed" ? "The token did not match. Copy it again from the host terminal."
    : error && !/^(connection closed|disconnected|bad token)$/i.test(error.trim())
      ? /websocket|network|timed? ?out|econn|could not connect|failed to connect/i.test(error)
        ? "Could not reach the local agent host. Check it is running, then try Connect again."
        : `${error} Check the local agent host, then try Connect again.`
      : null;

  const statusView = presentation === "status";
  const showTokenInDetails = statusView && figmaToken === "present";
  const hasDetails = !!hostVersion || showTokenInDetails;
  const stateLabel = connected ? "Connected" : connecting ? "Connecting…" : actionableError ? "Error" : "Not connected";
  const stateTone = connected ? "success" : connecting ? "warning" : actionableError ? "danger" : "";

  return (
    <section
      className={statusView
        ? "figlink-connection flex flex-col gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)] border-0 bg-transparent p-0"
        : "ds-section figlink-connection flex flex-col gap-x-[var(--ds-gap-group,16px)] gap-y-[var(--ds-vgap-group,20px)]"}
      aria-labelledby={statusView || connected ? titleId : undefined}
      aria-label={statusView || connected ? undefined : "Host pairing"}
      aria-busy={connecting}
    >
      {statusView ? (
        <div className="ds-connection-header">
          <h2 id={titleId} className="ds-connection-name m-0 min-w-0 truncate">Built-in chat</h2>
          {connected ? <ConnectedToggle onDisconnect={onDisconnect} /> : (
            <span className={`ds-connection-state${stateTone ? ` ds-connection-state--${stateTone}` : ""}`} role="status">
              <span className="ds-connection-dot bg-current" aria-hidden="true" />
              {stateLabel}
            </span>
          )}
        </div>
      ) : connected ? (
        <div className="flex items-center justify-between gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)]">
          <h2 id={titleId} className="m-0 font-semibold text-sm" aria-live="polite">Connected to host</h2>
          <ConnectedToggle onDisconnect={onDisconnect} />
        </div>
      ) : null}
      {connected ? (
        (hasDetails || figmaToken !== "unknown") && (
          <div className="flex flex-col gap-y-[var(--ds-vspace-1)]">
            {hasDetails && (
              <details className="text-xs text-muted-foreground">
                <DisclosureSummary>Details</DisclosureSummary>
                <div className="ms-1.5 mt-[var(--ds-vspace-1)] flex flex-col gap-y-[var(--ds-vspace-1)] border-s border-border ps-3">
                  {hostVersion && <p className="m-0">Host version v{hostVersion}</p>}
                  {showTokenInDetails && <FigmaTokenStatus status={figmaToken} />}
                </div>
              </details>
            )}
            {!showTokenInDetails && <FigmaTokenStatus status={figmaToken} />}
          </div>
        )
      ) : (
        <form className="flex flex-col gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)]" onSubmit={(event) => { event.preventDefault(); if (token.trim() && !connecting) onConnect(); }}>
          <div className="flex flex-col gap-x-1 gap-y-[var(--ds-vspace-1)]">
            <div className="flex items-center gap-x-1">
              <Label htmlFor={tokenId}>Pairing token</Label>
              <InfoTip>{connecting ? "Checking the pairing token…" : "Copy the token from your local agent host."}</InfoTip>
            </div>
            <div className="flex items-start gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)]">
              <Input id={tokenId} className="min-w-0 flex-1" autoComplete="off" aria-describedby={actionableError ? errorId : hintId} aria-invalid={connection === "auth-failed" || undefined} disabled={connecting} onChange={(event) => onTokenChange(event.target.value)} placeholder="Paste token" size="sm" spellCheck={false} type="password" value={token} />
              <Button disabled={!token.trim() || connecting} size="sm" type="submit">{connecting ? "Connecting…" : "Connect"}</Button>
            </div>
            {actionableError ? <p id={errorId} className="m-0 text-destructive-foreground text-xs leading-relaxed" role="alert">{actionableError}</p>
              : <p id={hintId} className="sr-only">{connecting ? "Checking the pairing token…" : "Copy the token from your local agent host."}</p>}
          </div>
        </form>
      )}
    </section>
  );
}

/** Shows whether the host has a Figma REST token, which comments need. */
/** The connected state is also the way out: hover or focus swaps the label for Disconnect. No fill, colour only. */
function ConnectedToggle({ onDisconnect }: { onDisconnect: () => void }) {
  return (
    <button type="button" onClick={onDisconnect} aria-label="Connected. Disconnect from the host" className="group ds-connection-state ds-connection-state--success cursor-pointer bg-transparent p-0 outline-none focus-visible:outline-2 focus-visible:outline-[var(--ds-focus)]">
      <span className="ds-connection-dot bg-current group-hover:bg-[var(--ds-danger)]! group-focus-visible:bg-[var(--ds-danger)]!" aria-hidden="true" />
      <span className="grid">
        <span className="col-start-1 row-start-1 text-end group-hover:invisible group-focus-visible:invisible">Connected</span>
        <span className="invisible col-start-1 row-start-1 text-end text-[var(--ds-danger)] group-hover:visible group-focus-visible:visible">Disconnect</span>
      </span>
    </button>
  );
}

export function FigmaTokenStatus({ status }: { status: "unknown" | "present" | "missing" }) {
  if (status === "unknown") return null;
  const ok = status === "present";
  return (
    <p className="m-0 flex items-start gap-x-1.5 gap-y-[calc(6px*var(--ds-vertical-space-scale,1.25))] text-xs leading-relaxed" role="status">
      <span aria-hidden className={`mt-[var(--ds-vspace-1)] size-2 shrink-0 rounded-full ${ok ? "bg-[var(--ds-success)]" : "bg-[var(--ds-warning)]"}`} />
      <span className={ok ? "text-muted-foreground" : "text-foreground"}>
        {ok ? "Figma token set. Comments are available." : "No Figma token. Add FIGMA_TOKEN to figlink-codebase/.env and restart the start file to use comments."}
      </span>
    </p>
  );
}
