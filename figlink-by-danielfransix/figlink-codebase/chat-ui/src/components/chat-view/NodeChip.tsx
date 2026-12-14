import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { badgeVariants } from "@ds/ui/badge";
import { cn } from "@ds/lib/utils";
import type { NodeTarget } from "@/host/node-navigation.ts";

/** Layer attachments navigate to the saved layer; screenshot chips retain
 * their separate image-preview interaction. Failures stay beside the chip. */
export function NodeChip({ target, name, nodeType, className, onNavigate }: {
  target: NodeTarget;
  name: string;
  nodeType?: string;
  className?: string;
  onNavigate: (target: NodeTarget) => Promise<string | null>;
}): ReactElement {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try { setError(await onNavigate(target)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not open this layer. Try again."); }
    finally { inFlight.current = false; setBusy(false); }
  };
  return (
    <span className="inline-flex max-w-full flex-col items-start align-middle">
      <button type="button" onClick={() => { void navigate(); }} disabled={busy} aria-busy={busy}
        aria-label={`Show ${name} in Figma`} title={`${name}${nodeType ? ` (${nodeType.toLowerCase()})` : ""} · Show in Figma`}
        className={cn(badgeVariants({ variant: "outline", size: "lg" }), className)}>
        <span className="min-w-0 truncate">{name}</span>
      </button>
      {error && <span role="alert" className="mt-1 max-w-64 whitespace-normal text-xs leading-relaxed text-destructive-foreground">
        {error}{" "}<button type="button" onClick={() => { void navigate(); }} className="cursor-pointer rounded-sm font-medium underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-[var(--ds-focus)]">Retry</button>
      </span>}
    </span>
  );
}
