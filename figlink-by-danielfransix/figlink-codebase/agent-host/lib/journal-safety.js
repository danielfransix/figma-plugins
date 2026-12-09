"use strict";

// Best-effort credential redaction for archived evidence, not an instruction filter.
// Local conversation text can still be sensitive; exports require the user's care.
const SECRET_KEYS = /^(?:authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|pairing[_-]?token|password|secret|token)$/i;
function redactJournal(value) {
  const secrets = ["FIGMA_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]
    .map((key) => process.env[key]).filter((v) => typeof v === "string" && v.length >= 8);
  function visit(item) {
    if (typeof item === "string") {
      let text = item;
      for (const secret of secrets) text = text.split(secret).join("[credential redacted]");
      return text.replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{12,}={0,2}/gi, "Bearer [credential redacted]");
    }
    if (Array.isArray(item)) return item.map(visit);
    if (!item || typeof item !== "object") return item;
    const output = {};
    for (const [key, content] of Object.entries(item)) {
      Object.defineProperty(output, key, { value: SECRET_KEYS.test(key) ? "[credential redacted]" : visit(content), enumerable: true, writable: true, configurable: true });
    }
    return output;
  }
  return visit(value);
}

module.exports = { redactJournal };
