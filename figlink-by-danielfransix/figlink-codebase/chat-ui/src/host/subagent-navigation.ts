import type { ChatMessage } from "./store.ts";

type SubagentMessage = Extract<ChatMessage, { kind: "subagent" }>;

function agentIndex(messages: ChatMessage[]) {
  const agents = new Map<string, SubagentMessage>();
  for (const message of messages) {
    if (message.kind === "subagent") agents.set(message.agentId, message);
  }
  return agents;
}

export function agentPath(messages: ChatMessage[], agentId: string) {
  const agents = agentIndex(messages);
  const path: SubagentMessage[] = [];
  const visited = new Set<string>();
  let id: string | undefined = agentId;
  while (id && !visited.has(id)) {
    visited.add(id);
    const row = agents.get(id);
    if (!row) break;
    path.unshift(row);
    id = row.parentAgentId;
  }
  return path;
}

export function agentMessages(messages: ChatMessage[], id?: string) {
  const agents = agentIndex(messages);
  return messages.filter(message => {
    if (message.kind !== "subagent") return message.agentId === id;
    if (agents.get(message.agentId) !== message) return false;
    // A truncated/reconnected history may omit an ancestor. Keep the child
    // discoverable in the main chat without mixing its transcript into it.
    const parentId = message.parentAgentId;
    const parent = parentId && parentId !== message.agentId && agents.has(parentId) ? parentId : undefined;
    return parent === id;
  });
}
