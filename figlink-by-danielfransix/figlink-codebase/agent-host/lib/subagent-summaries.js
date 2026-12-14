"use strict";

// Compact public recovery metadata, saved in the conversation's existing
// transaction. The journal remains the complete source of work and results.
const { redactJournal } = require("./journal-safety");
const STATUSES = new Set(["running", "completed", "failed", "unknown"]);
const LIMITS = { name: 200, task: 1000, report: 4000, lifecycleReason: 1000 };
const SUMMARY_LIMIT = 256;
const TOOL_LIMIT = 3;
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
function preview(text, limit) {
  return text.length > limit ? text.slice(0, limit) + "\n[Saved preview; complete output remains in the conversation journal.]" : text;
}

function mergeSubagentSummary(value, rawEvent) {
  if (!rawEvent || typeof rawEvent.agentId !== "string" || !rawEvent.agentId) return null;
  if (!["subagent", "text", "tool_use", "tool_result"].includes(rawEvent.type)) return null;
  const event = redactJournal(Object.fromEntries([
    "type", "agentId", "parentAgentId", "name", "task", "status", "report", "lifecycleReason",
    "id", "anchorId", "text", "timestamp", "completed", "toolUseId", "content", "isError",
  ].filter(key => own(rawEvent, key)).map(key => [key, rawEvent[key]])));
  if (!value.subagentSummaries || typeof value.subagentSummaries !== "object" || Array.isArray(value.subagentSummaries)) value.subagentSummaries = {};
  const summaries = value.subagentSummaries;
  const previous = own(summaries, event.agentId) ? summaries[event.agentId] : null;
  const summary = { ...(previous && typeof previous === "object" ? previous : {}), agentId: event.agentId };
  value.subagentSummaryOrder = (Number.isSafeInteger(value.subagentSummaryOrder) ? value.subagentSummaryOrder : 0) + 1;
  summary.updatedOrder = value.subagentSummaryOrder;
  if (typeof event.parentAgentId === "string" && event.parentAgentId) summary.parentAgentId = event.parentAgentId;
  if (event.type === "subagent") {
    for (const [field, limit] of Object.entries(LIMITS)) {
      if (typeof event[field] === "string" && event[field]) summary[field] = preview(event[field], limit);
    }
    if (STATUSES.has(event.status)) summary.status = event.status;
  } else if (typeof event.text === "string" && event.text) {
    summary.lastMessage = {
      ...(event.id && previous?.lastMessage?.id === event.id ? previous.lastMessage : {}),
      ...(typeof event.id === "string" ? { id: event.id } : {}),
      ...(typeof event.anchorId === "string" ? { anchorId: event.anchorId } : {}),
      text: preview(event.text, 2000),
      ...(typeof event.timestamp === "string" ? { timestamp: event.timestamp } : {}),
      ...(typeof event.completed === "boolean" ? { completed: event.completed } : {}),
    };
  } else if (["tool_use", "tool_result"].includes(event.type) && typeof event.toolUseId === "string" && event.toolUseId) {
    const tools = Array.isArray(summary.lastTools) ? summary.lastTools : [];
    const previousTool = tools.find(tool => tool.toolUseId === event.toolUseId);
    const tool = { ...previousTool, toolUseId: event.toolUseId, name: previousTool?.name || "tool" };
    if (event.type === "tool_use") {
      if (typeof event.name === "string") tool.name = preview(event.name, 200);
      tool.status = "running";
    } else {
      tool.status = event.isError ? "error" : "ok";
      tool.isError = !!event.isError;
      if (typeof event.content === "string") tool.result = preview(event.content, 2000);
    }
    summary.lastTools = [...tools.filter(item => item.toolUseId !== tool.toolUseId), tool].slice(-TOOL_LIMIT);
  }
  // Missing lifecycle evidence never establishes that an observed child is live.
  summary.status ||= "unknown";
  Object.defineProperty(summaries, event.agentId, { value: summary, enumerable: true, writable: true, configurable: true });
  // Keep current work plus the most recent terminal children. The complete
  // journal remains intact when old compact summaries leave this display index.
  if (!previous || event.type === "subagent" && summary.status !== "running") {
    const all = Object.values(summaries);
    let excess = all.length - SUMMARY_LIMIT;
    if (excess > 0) {
      const protectedIds = new Set();
      for (const item of all) if (item.status === "running") {
        let current = item;
        while (current && !protectedIds.has(current.agentId)) {
          protectedIds.add(current.agentId);
          current = current.parentAgentId && own(summaries, current.parentAgentId) ? summaries[current.parentAgentId] : null;
        }
      }
      for (const oldest of all.filter(item => !protectedIds.has(item.agentId)).sort((a, b) => (a.updatedOrder || 0) - (b.updatedOrder || 0))) {
        if (excess-- <= 0) break;
        delete summaries[oldest.agentId];
        value.subagentSummariesTruncated = true;
      }
    }
  }
  return summary;
}

function subagentSummaryRows(value, { runtimeAlive = false } = {}) {
  const summaries = value.subagentSummaries;
  if (!summaries || typeof summaries !== "object" || Array.isArray(summaries)) return [];
  return Object.values(summaries).filter(summary => summary && typeof summary.agentId === "string").map(summary => {
    const { updatedOrder, ...metadata } = summary;
    const row = { ...metadata, id: "agent:" + summary.agentId, kind: "subagent" };
    if (!STATUSES.has(row.status)) row.status = "unknown";
    if (!runtimeAlive && row.status === "running") {
      row.status = "unknown";
      row.lifecycleReason ||= "The host cannot confirm whether this subagent is still running. Review saved work before restarting it.";
    }
    if (Array.isArray(row.lastTools)) row.lastTools = row.lastTools.map(tool => ({ ...tool, status: (!runtimeAlive || row.status !== "running") && tool.status === "running" ? "unknown" : tool.status }));
    return row;
  });
}

module.exports = { mergeSubagentSummary, subagentSummaryRows };
