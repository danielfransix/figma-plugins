import { AsteriskIcon, CodeXmlIcon } from "@ds/ui/icons";
import type { ReactElement } from "react";
import type { AgentId } from "@/host/protocol.ts";

export function AgentIcon({ agent, className }: { agent: AgentId; className?: string }): ReactElement {
  return agent === "claude" ? <AsteriskIcon className={className} /> : <CodeXmlIcon className={className} />;
}
