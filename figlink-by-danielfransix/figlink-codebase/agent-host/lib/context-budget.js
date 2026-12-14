"use strict";

// A byte limit is a storage guard, not a model capability. Until native CLIs
// expose a complete request counter, UTF-8 bytes conservatively bound text
// tokens. Image and hidden-prefix reserves remain explicitly estimated.
const FALLBACK_WINDOW = 32768;
const REQUEST_MAX_BYTES = 32 * 1024 * 1024;
const MIN_PACKET_BYTES = 8192;
const positive = n => Number.isSafeInteger(n) && n > 0;
const bytes = text => Buffer.byteLength(String(text || ""), "utf8");
const error = (code, message) => Object.assign(new Error(message), { code });

function formatContextTurn(packetText, userText, notice) {
  return (notice ? `Continuity notice: ${notice}\n\n` : "") +
    (packetText ? `${packetText}\n\nCurrent user message (execute this task, do not replay historical tool calls):\n${userText}` : userText);
}

async function measure(chat, request) {
  if (chat.measureContextRequest) {
    const result = await chat.measureContextRequest(request);
    if (positive(result?.inputTokens) && positive(result?.requestBytes)) return { ...result,
      inputTokens: result.inputTokens + (result.imageTokensUnknown ? (result.imageCount || (request.attachments || []).filter(item => item?.kind === "image").length) * 16384 : 0) };
  }
  const images = (request.attachments || []).filter(item => item?.kind === "image");
  const size = bytes(request.text) + bytes(JSON.stringify(request.context || {})) + bytes(JSON.stringify(request.attachments || []));
  return { inputTokens: Math.max(1, size + images.length * 16384), requestBytes: Math.max(1, size + images.reduce((sum, image) => sum + Math.ceil((image.size || 0) * 4 / 3), 0)),
    confidence: "estimated", source: "utf8-byte-upper-bound-with-image-reserve", imageTokensUnknown: images.length > 0 };
}

async function prepareContextBudget({ chat, request, nativeSessionId, maxBytes }) {
  const capabilities = await chat.getContextBudgetCapabilities?.() || { source: "unknown-adapter-conservative-fallback", confidence: "unknown" };
  if (capabilities.confidence === "unknown" && chat.getContextBudgetCapabilities) {
    throw error("CONTEXT_LIMIT_UNKNOWN", "The destination runtime did not report a usable context limit and no matching model metadata is available. Update the native CLI or configure its model context limit before transferring. Queued work was not sent.");
  }
  if ((capabilities.requiresUnknownSessionBudget || capabilities.existingContextKnown === false) && nativeSessionId) {
    throw error("CONTEXT_SESSION_BUDGET_UNKNOWN", "The resumed session's occupied context is unavailable. Continue that native session or start a fresh Figlink chat before transferring; queued work was not sent.");
  }
  const contextWindow = positive(capabilities.contextWindowTokens) ? capabilities.contextWindowTokens : FALLBACK_WINDOW;
  const outputReserve = positive(capabilities.maxOutputTokens) ? capabilities.maxOutputTokens : Math.min(16384, Math.floor(contextWindow / 5));
  const overheadReserve = Number.isSafeInteger(capabilities.hiddenOverheadTokens) && capabilities.hiddenOverheadTokens >= 0 ? capabilities.hiddenOverheadTokens : 8192;
  const existing = positive(capabilities.existingInputTokens) ? capabilities.existingInputTokens : 0;
  const safetyReserve = Math.max(2048, Math.ceil(contextWindow * 0.05));
  const inputLimit = Math.min(positive(capabilities.maxInputTokens) ? capabilities.maxInputTokens : contextWindow, contextWindow - outputReserve);
  const availableInputTokens = inputLimit - overheadReserve - existing - safetyReserve;
  const requestMaxBytes = Math.min(positive(capabilities.requestMaxBytes) ? capabilities.requestMaxBytes : REQUEST_MAX_BYTES, maxBytes);
  const current = await measure(chat, request);
  const packetMaxBytes = Math.floor(Math.min(maxBytes, requestMaxBytes - current.requestBytes - 1024, availableInputTokens - current.inputTokens - 1024));
  if (packetMaxBytes < MIN_PACKET_BYTES) throw error("CONTEXT_REQUEST_TOO_LARGE", "The current message, attachments and reserved session context leave too little room for a handoff. Reduce the current attachments or use a fresh session with a larger input budget. Queued work was not sent.");
  return { packetMaxBytes, availableInputTokens, requestMaxBytes, contextWindowTokens: contextWindow, maxInputTokens: inputLimit,
    outputReserveTokens: outputReserve, hiddenOverheadTokens: overheadReserve, existingInputTokens: existing, safetyReserveTokens: safetyReserve,
    outputReserveSource: positive(capabilities.maxOutputTokens) ? "reported-output-maximum" : "figlink-policy-estimate",
    source: capabilities.source || "unknown", confidence: capabilities.confidence || "unknown", requestMaxBytesSource: capabilities.requestMaxBytesSource || "figlink-serialization-safety",
    counting: current.source, imageTokensUnknown: !!current.imageTokensUnknown };
}

async function checkContextRequest({ chat, request, budget }) {
  const measurement = await measure(chat, request);
  const fits = measurement.inputTokens <= budget.availableInputTokens && measurement.requestBytes <= budget.requestMaxBytes;
  return { fits, measurement, report: { ...budget, inputTokens: measurement.inputTokens, requestBytes: measurement.requestBytes,
    counting: measurement.source, countConfidence: measurement.confidence, imageTokensUnknown: !!measurement.imageTokensUnknown } };
}

module.exports = { prepareContextBudget, checkContextRequest, formatContextTurn, FALLBACK_WINDOW };
