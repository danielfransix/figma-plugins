// Small pure helpers for the chat view. Erasable TypeScript only (runs under node --test).

export function truncate(text: string, max: number): string {
  if (max <= 0) return "";
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)).trimEnd() + "\u2026";
}

/** Keep the head of a long result and report how much was cut. */
export function truncateResult(text: string, maxChars = 1200, maxLines = 24): { text: string; truncated: boolean } {
  let out = text;
  let truncated = false;
  const lines = out.split("\n");
  if (lines.length > maxLines) {
    out = lines.slice(0, maxLines).join("\n");
    truncated = true;
  }
  if (out.length > maxChars) {
    out = out.slice(0, maxChars);
    truncated = true;
  }
  return { text: out, truncated };
}

export function firstLine(text: string): string {
  const i = text.indexOf("\n");
  return (i === -1 ? text : text.slice(0, i)).trim();
}

export function basename(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  if (!trimmed) return path;
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n < 1000) return String(Math.round(n));
  if (n < 10000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "k";
  if (n < 1000000) return Math.round(n / 1000) + "k";
  return (n / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
}

export function formatCost(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "";
  if (usd < 0.01) return "<$0.01";
  return "$" + usd.toFixed(usd < 1 ? 3 : 2).replace(/0$/, "");
}

export function formatUsage(usage: { inputTokens: number; outputTokens: number; costUsd: number }): string {
  const total = (usage.inputTokens || 0) + (usage.outputTokens || 0);
  if (total <= 0 && !(usage.costUsd > 0)) return "";
  const parts = [`${formatTokens(usage.inputTokens)} in`, `${formatTokens(usage.outputTokens)} out`];
  const cost = formatCost(usage.costUsd);
  if (cost) parts.push(cost);
  return parts.join(" \u00b7 ");
}

/** Selection chips: first `max` nodes plus the overflow count. */
export function limitChips<T>(items: readonly T[], max = 5): { shown: T[]; more: number } {
  return { shown: items.slice(0, max), more: Math.max(0, items.length - max) };
}
