// One-line summary of a tool call's input, for the collapsed tool row.
import { basename, firstLine, truncate } from "./text.ts";

function str(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

export function summarizeToolInput(name: string, input: unknown, max = 80): string {
  if (typeof input === "string") return truncate(firstLine(input), max);
  if (!input || typeof input !== "object") return "";
  const o = input as Record<string, unknown>;
  const path = str(o.file_path) ?? str(o.path) ?? str(o.notebook_path);
  const lower = name.toLowerCase();
  let s: string | undefined;
  if (lower === "bash" || lower === "shell" || str(o.command)) {
    const cmd = o.command;
    s = Array.isArray(cmd) ? cmd.join(" ") : str(cmd);
  }
  if (s === undefined && path) s = path;
  if (s === undefined) s = str(o.pattern) ?? str(o.query) ?? str(o.url) ?? str(o.description) ?? str(o.prompt);
  if (s === undefined) {
    const firstString = Object.values(o).find((v) => typeof v === "string" && v) as string | undefined;
    if (firstString) s = firstString;
    else {
      try {
        s = JSON.stringify(o);
      } catch {
        s = "";
      }
      if (s === "{}") s = "";
    }
  }
  return truncate(firstLine(s ?? ""), max);
}

/** Short display name: strips the mcp__server__ prefix. */
export function displayToolName(name: string): string {
  const m = /^mcp__[^_]+(?:_[^_]+)*?__(.+)$/.exec(name);
  return m ? m[1] : name;
}

export function formatToolInput(input: unknown, maxChars = 1200): string {
  let s: string;
  if (typeof input === "string") s = input;
  else {
    try {
      s = JSON.stringify(input, null, 2) ?? "";
    } catch {
      s = String(input);
    }
  }
  return s.length > maxChars ? s.slice(0, maxChars) + "\n\u2026" : s;
}

export { basename };
