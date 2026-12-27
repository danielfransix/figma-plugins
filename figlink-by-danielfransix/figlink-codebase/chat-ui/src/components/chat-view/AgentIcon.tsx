import { AsteriskIcon, CodeXmlIcon, SparkleIcon } from "@ds/ui/icons";
import type { ReactElement } from "react";
import type { AgentId } from "@/host/protocol.ts";

export function AgentIcon({ agent, className }: { agent: AgentId; className?: string }): ReactElement {
  if (agent === "claude") return <AsteriskIcon className={className} />;
  if (agent === "antigravity") return <SparkleIcon className={className} />;
  return <CodeXmlIcon className={className} />;
}
