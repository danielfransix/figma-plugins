// Pure helpers for the setup panel (unit-tested in helpers.test.ts).

/** Trim whitespace and one pair of surrounding quotes, as pasted from "Copy as path". */
export function cleanFolderInput(raw: string): string {
  let s = raw.trim();
  while (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0]) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", else a short date. */
export function formatRelativeDate(ms: number, now: number = Date.now()): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const diff = Math.max(0, now - ms);
  const min = Math.floor(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return "yesterday";
  if (d < 14) return `${d} days ago`;
  return new Date(ms).toISOString().slice(0, 10);
}

export function shortId(id: string, length = 8): string {
  return id.slice(0, length);
}

/** "2 selected: Header, Button" / "Nothing selected". */
export function summarizeSelection(names: string[], max = 3): string {
  if (names.length === 0) return "Nothing selected";
  const shown = names.slice(0, max).join(", ");
  const rest = names.length - max;
  return `${names.length} selected: ${shown}${rest > 0 ? ` +${rest} more` : ""}`;
}

/** Last two path segments, for compact display of long folder paths. */
export function shortFolder(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return path;
  return `.../${parts.slice(-2).join("/")}`;
}
