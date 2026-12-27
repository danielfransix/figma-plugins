"use strict";

// Only public model limits are returned. Do not retain model instructions from
// the native catalogue or turn metadata in FigLink's conversation journal.
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const FALLBACK_CONTEXT_TOKENS = 200000;
const NATIVE_OVERHEAD_TOKENS = 16384;
const REQUEST_MAX_BYTES = 32 * 1024 * 1024;
const positive = value => Number.isSafeInteger(value) && value > 0 ? value : undefined;
const nonnegative = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;

async function codexCapabilities({ model, config = {}, runtime = {}, sessionExists = false, home, readFile = fs.readFile } = {}) {
  let record;
  let metadataUpdatedAt;
  try {
    const file = path.join(home || process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "models_cache.json");
    const source = await readFile(file, "utf8");
    if (Buffer.byteLength(source) <= 16 * 1024 * 1024) {
      const parsed = JSON.parse(source);
      const nativeProvider = !config.model_provider || config.model_provider === "openai";
      record = nativeProvider && Array.isArray(parsed.models) ? parsed.models.find(item => item?.slug === model) : undefined;
      if (typeof parsed.fetched_at === "string" && Number.isFinite(Date.parse(parsed.fetched_at))) metadataUpdatedAt = parsed.fetched_at;
    }
  } catch { /* A missing/stale catalogue never supplies authoritative limits. */ }
  const percent = positive(record?.effective_context_window_percent);
  const scale = value => positive(value) && percent && percent <= 100 ? Math.floor(value * percent / 100) : positive(value);
  const configured = positive(config.model_context_window);
  const catalogue = positive(record?.context_window);
  const maximum = positive(record?.max_context_window);
  const configuredWindow = configured && scale(maximum ? Math.min(configured, maximum) : configured);
  const contextWindowTokens = positive(runtime.contextWindowTokens) || configuredWindow || scale(catalogue) || FALLBACK_CONTEXT_TOKENS;
  const source = positive(runtime.contextWindowTokens) ? "codex-runtime-token-usage"
    : configuredWindow ? "codex-effective-config-and-model-catalogue"
    : catalogue ? "codex-local-model-catalogue" : "conservative-fallback-unverified";
  const input = positive(record?.max_input_tokens);
  const output = positive(record?.max_output_tokens);
  return {
    model, contextWindowTokens,
    ...(input ? { maxInputTokens: Math.min(input, contextWindowTokens) } : {}),
    ...(output ? { maxOutputTokens: output } : {}),
    existingInputTokens: nonnegative(runtime.existingInputTokens) ?? (sessionExists ? undefined : 0),
    existingContextKnown: runtime.existingInputTokens === 0 || !!positive(runtime.existingInputTokens) || !sessionExists,
    source, confidence: positive(runtime.contextWindowTokens) ? "reported" : configuredWindow || catalogue ? "estimated" : "unknown",
    ...(metadataUpdatedAt ? { metadataUpdatedAt } : {}),
    requestMaxBytes: REQUEST_MAX_BYTES, requestMaxBytesSource: "figlink-serialization-safety", hiddenOverheadTokens: NATIVE_OVERHEAD_TOKENS,
    canCountTokens: false,
  };
}

function claudeCapabilities({ model, runtime = {}, sessionExists = false } = {}) {
  const reported = positive(runtime.contextWindowTokens);
  return {
    model, contextWindowTokens: reported || FALLBACK_CONTEXT_TOKENS,
    ...(positive(runtime.maxOutputTokens) ? { maxOutputTokens: runtime.maxOutputTokens } : {}),
    existingInputTokens: nonnegative(runtime.existingInputTokens) ?? (sessionExists ? undefined : 0),
    existingContextKnown: runtime.existingInputTokens === 0 || !!positive(runtime.existingInputTokens) || !sessionExists,
    source: reported ? runtime.source || "claude-native-model-usage" : "conservative-fallback-unverified",
    confidence: reported ? "reported" : "unknown",
    requestMaxBytes: REQUEST_MAX_BYTES, requestMaxBytesSource: "figlink-serialization-safety",
    hiddenOverheadTokens: runtime.includesNativeOverhead ? 0 : NATIVE_OVERHEAD_TOKENS,
    canCountTokens: false,
  };
}

function antigravityCapabilities({ model, runtime = {}, sessionExists = false } = {}) {
  const reported = positive(runtime.contextWindowTokens);
  return {
    model, contextWindowTokens: reported || FALLBACK_CONTEXT_TOKENS,
    ...(positive(runtime.maxOutputTokens) ? { maxOutputTokens: runtime.maxOutputTokens } : {}),
    existingInputTokens: nonnegative(runtime.existingInputTokens) ?? (sessionExists ? undefined : 0),
    existingContextKnown: runtime.existingInputTokens === 0 || !!positive(runtime.existingInputTokens) || !sessionExists,
    source: reported ? runtime.source || "antigravity-acp-usage-update" : "conservative-fallback-unverified",
    confidence: reported ? "reported" : "unknown",
    requestMaxBytes: REQUEST_MAX_BYTES, requestMaxBytesSource: "figlink-serialization-safety",
    hiddenOverheadTokens: runtime.includesNativeOverhead ? 0 : NATIVE_OVERHEAD_TOKENS,
    canCountTokens: false,
  };
}

// A byte-level upper bound for visible text avoids claiming an exact tokenizer
// for native CLI authentication. Native system/tools/workspace overhead remains
// unobservable, and images have separate provider accounting. Callers must keep
// the explicit flags and reserve headroom rather than treating this as exact.
function measureVisibleRequest(text, { requestBytes, images = 0 } = {}) {
  const visibleBytes = Buffer.byteLength(String(text || ""), "utf8");
  return {
    inputTokens: visibleBytes, requestBytes: requestBytes ?? visibleBytes,
    confidence: "estimated", source: "utf8-byte-upper-bound",
    includesNativeOverhead: false, hasImages: images > 0, imageTokensUnknown: images > 0,
    imageCount: images,
  };
}

module.exports = { codexCapabilities, claudeCapabilities, antigravityCapabilities, measureVisibleRequest, positive };
