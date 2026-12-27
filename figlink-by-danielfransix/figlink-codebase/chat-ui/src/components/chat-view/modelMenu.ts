// Pure helpers for the composer's model / reasoning / permissions menu (unit-tested in modelMenu.test.ts).
import type { AgentId, Model, PermissionMode, Transport } from "../../host/protocol.ts";

export const AGENT_LABELS: Record<AgentId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
};

export const AGENT_SHORT_LABELS: Record<AgentId, string> = {
  claude: "Claude",
  codex: "Codex",
  antigravity: "Antigravity",
};

export const PERMISSION_ITEMS: { value: PermissionMode; label: string; description: string }[] = [
  { value: "manual", label: "Ask first", description: "Ask before using tools that aren't already allowed." },
  { value: "acceptEdits", label: "Accept edits", description: "Edits go through. Ask for other tools." },
  { value: "auto", label: "Auto", description: "Approve routine actions automatically. Ask when needed." },
  { value: "bypassPermissions", label: "Full access", description: "Run every action without asking or safety checks." },
  { value: "plan", label: "Plan", description: "Read and propose a plan. Nothing changes until you approve it." },
];

export const TRANSPORT_ITEMS: { value: Transport; label: string; description: string }[] = [
  { value: "cli", label: "CLI", description: "The agent runs Figlink commands in a shell." },
  { value: "mcp", label: "MCP", description: "The agent uses the Figlink MCP server on port 39399." },
];

export const CODEX_PERMISSION_NOTE = "Codex cannot ask, so Ask first and Plan are read-only there.";

const EFFORT_LABELS: Record<string, string> = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

export function effortLabel(effort: string): string {
  if (!effort) return "Default";
  return EFFORT_LABELS[effort] ?? effort.charAt(0).toUpperCase() + effort.slice(1);
}

export function permissionLabel(mode: PermissionMode): string {
  return PERMISSION_ITEMS.find((p) => p.value === mode)?.label ?? mode;
}

/** "sonnet" -> "Sonnet" when the model list has not loaded; full names stay as they are. */
export function modelLabel(models: Model[], id: string): string {
  if (!id) return "Model";
  const m = models.find((x) => x.id === id);
  if (m) return m.label || m.id;
  return /^[a-z]+$/.test(id) ? id.charAt(0).toUpperCase() + id.slice(1) : id;
}

/** Text on the composer button, e.g. "Sonnet 5.5 · Medium". */
export function triggerLabel(models: Model[], model: string, effort: string): string {
  const base = modelLabel(models, model);
  const efforts = models.find((m) => m.id === model)?.efforts ?? [];
  return effort && efforts.includes(effort) ? `${base} · ${effortLabel(effort)}` : base;
}

export function filterModels(models: Model[], query: string): Model[] {
  const q = query.trim().toLowerCase();
  if (!q) return models;
  return models.filter((m) => m.id.toLowerCase().includes(q) || (m.label || "").toLowerCase().includes(q));
}

/** Shown until the host has listed Claude's models. */
export const CLAUDE_FALLBACK_MODELS: Model[] = [
  { id: "fable", label: "Fable" },
  { id: "opus", label: "Opus" },
  { id: "sonnet", label: "Sonnet" },
  { id: "haiku", label: "Haiku" },
];
