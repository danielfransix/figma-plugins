import { useId, useState } from "react";
import { Badge } from "@ds/ui/badge";
import { XIcon } from "@ds/ui/icons";
import type { SelectionNode } from "@/host/protocol.ts";

/** Live canvas selection: removing a reference deselects the original layer. */
export function ExternalSelection({ nodes, onDeselect }: {
  nodes: readonly Pick<SelectionNode, "id" | "name">[];
  onDeselect: (nodeId: string) => Promise<string | null>;
}) {
  const labelId = useId();
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const deselect = async (nodeId: string) => {
    setError(null);
    setPending((current) => new Set(current).add(nodeId));
    try { setError(await onDeselect(nodeId)); }
    catch { setError("Could not deselect that layer. Try again."); }
    finally { setPending((current) => { const next = new Set(current); next.delete(nodeId); return next; }); }
  };
  return (
    <section className="ds-section flex min-w-0 flex-col gap-x-[var(--ds-gap-group,16px)] gap-y-[var(--ds-vgap-group,20px)] text-xs leading-relaxed" aria-labelledby={labelId}>
      <p className="m-0 text-muted-foreground">
        Select specific layers in Figma so your agent can access their references, context and screenshots.
      </p>
      <div className="flex min-w-0 flex-col gap-y-[var(--ds-vspace-1)]">
        <span id={labelId} className="font-medium text-foreground">Selection</span>
        {nodes.length ? (
          <ul className="m-0 flex min-w-0 max-w-full list-none flex-wrap gap-x-[var(--ds-gap-related,8px)] gap-y-[var(--ds-vgap-related,10px)] p-0" aria-label={`${nodes.length} selected layers`}>
            {nodes.map((node) => (
              <li key={node.id} className="flex min-w-0 max-w-full">
                <Badge variant="secondary" className="h-auto min-h-6 min-w-0 max-w-full px-2 py-1 text-xs" title={node.name}>
                  <span className="min-w-0 truncate">{node.name}</span>
                  <button type="button" aria-label={`Deselect ${node.name}`} title={`Deselect ${node.name}`} disabled={pending.has(node.id)}
                    onClick={() => void deselect(node.id)}
                    className="relative inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground after:absolute after:-inset-1 hover:text-foreground focus-visible:outline-2 focus-visible:outline-[var(--ds-focus)] focus-visible:outline-offset-2 disabled:cursor-default disabled:opacity-50">
                    <XIcon className="size-3" aria-hidden="true" />
                  </button>
                </Badge>
              </li>
            ))}
          </ul>
        ) : <p className="m-0 text-muted-foreground">Nothing selected</p>}
        {error && <p role="alert" className="m-0 text-destructive-foreground">{error}</p>}
      </div>
    </section>
  );
}
