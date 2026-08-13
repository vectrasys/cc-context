import { parseResponseBody } from "./protocol.js";

function jsonSize(value) {
  try {
    return JSON.stringify(value).length;
  } catch {
    return 0;
  }
}

export function estimateTokens(value) {
  if (value == null) return 0;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return Math.max(0, Math.ceil(text.length / 4));
}

export function blocks(content) {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? content : content ? [content] : [];
}

export function estimateBlockTokens(block) {
  if (!block) return 0;
  if (block.type === "image") return 1600;
  if (block.type === "tool_result" && Array.isArray(block.content)) {
    return block.content.reduce((sum, nested) => sum + estimateBlockTokens(nested), 0);
  }
  if (block.type === "tool_result") return estimateTokens(block.content);
  if (block.type === "tool_use" || block.type === "server_tool_use") {
    return estimateTokens(block.name) + estimateTokens(block.input);
  }
  if (block.type === "thinking" || block.type === "redacted_thinking") {
    return estimateTokens(block.thinking);
  }
  return estimateTokens(block.text ?? block.content ?? block);
}

function contentTokens(content) {
  return blocks(content).reduce((total, block) => total + estimateBlockTokens(block), 0);
}

function classifyMessages(messages = []) {
  const totals = {
    user: 0,
    assistant: 0,
    thinking: 0,
    toolCalls: 0,
    toolResults: 0,
    toolCallTokens: 0,
    toolResultTokens: 0,
    harness: 0,
  };
  for (const message of messages) {
    for (const block of blocks(message?.content)) {
      if (block?.type === "thinking" || block?.type === "redacted_thinking") {
        totals.thinking += estimateBlockTokens(block);
      } else if (block?.type === "tool_use") {
        totals.toolCalls += 1;
        totals.toolCallTokens += estimateBlockTokens(block);
      } else if (block?.type === "tool_result") {
        totals.toolResults += 1;
        totals.toolResultTokens += estimateBlockTokens(block);
      } else {
        const tokenCount = estimateBlockTokens(block);
        if (message?.role === "assistant") totals.assistant += tokenCount;
        else if (message?.role === "user") totals.user += tokenCount;
        else totals.harness += tokenCount;
      }
    }
  }
  return totals;
}

export function normalizeBreakdownToActual(analysis, actualInputTokens) {
  const actual = Number(actualInputTokens) || 0;
  if (!analysis || actual <= 0) return analysis;
  const estimated = analysis.breakdown?.reduce((sum, item) => sum + item.tokens, 0) || 0;
  const breakdown = (analysis.breakdown || []).map((item) => ({ ...item, estimatedTokens: item.tokens }));
  if (!estimated && !breakdown.length) {
    breakdown.push({ key: "unclassified", label: "Unclassified input", tokens: actual, estimatedTokens: 0 });
  }
  if (estimated > 0 && breakdown.length) {
    let allocated = 0;
    let cumulative = 0;
    for (const [index, item] of breakdown.entries()) {
      cumulative += (item.estimatedTokens / estimated) * actual;
      item.tokens = index === breakdown.length - 1
        ? actual - allocated
        : Math.max(0, Math.round(cumulative) - allocated);
      allocated += item.tokens;
    }
  }
  return {
    ...analysis,
    actualInputTokens: actual,
    utilization: analysis.contextWindow ? actual / analysis.contextWindow : 0,
    breakdownNormalized: estimated > 0,
    breakdown,
  };
}

export function analyzeRequest(body, contextWindow = 200_000) {
  if (!body || typeof body !== "object") {
    return { valid: false, estimatedInputTokens: 0, contextWindow, breakdown: [] };
  }
  const systemTokens = contentTokens(body.system);
  const tools = Array.isArray(body.tools) ? body.tools : [];
  const toolDefinitionTokens = tools.reduce((total, tool) => total + estimateTokens(tool), 0);
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const messageStats = classifyMessages(messages);
  const messageTokens = messages.reduce((total, message) => total + contentTokens(message.content), 0);
  const estimatedInputTokens = systemTokens + toolDefinitionTokens + messageTokens;
  const staticTokens = systemTokens + toolDefinitionTokens;
  const utilization = contextWindow ? estimatedInputTokens / contextWindow : 0;
  const staticShare = estimatedInputTokens ? staticTokens / estimatedInputTokens : 0;
  const toolResultShare = estimatedInputTokens ? messageStats.toolResultTokens / estimatedInputTokens : 0;

  return {
    valid: Array.isArray(body.messages),
    model: body.model || "unknown",
    stream: body.stream === true,
    maxTokens: body.max_tokens,
    contextWindow,
    estimatedInputTokens,
    utilization,
    staticShare,
    toolResultShare,
    systemTokens,
    toolDefinitionTokens,
    messageTokens,
    messageCount: messages.length,
    toolCount: tools.length,
    ...messageStats,
    breakdown: [
      { key: "system", label: "System", tokens: systemTokens },
      { key: "tools", label: "Tool definitions", tokens: toolDefinitionTokens },
      { key: "user", label: "User messages", tokens: messageStats.user },
      { key: "harness", label: "Harness messages", tokens: messageStats.harness },
      { key: "assistant", label: "Assistant", tokens: messageStats.assistant },
      { key: "tool-calls", label: "Tool calls", tokens: messageStats.toolCallTokens },
      { key: "tool-results", label: "Tool results", tokens: messageStats.toolResultTokens },
      { key: "thinking", label: "Thinking", tokens: messageStats.thinking },
    ].filter((item) => item.tokens > 0),
  };
}

function mergeUsage(target, usage = {}) {
  for (const key of [
    "input_tokens",
    "output_tokens",
    "cache_creation_input_tokens",
    "cache_read_input_tokens",
  ]) {
    if (typeof usage[key] === "number") target[key] = usage[key];
  }
}

export function analyzeResponse(text, contentType = "") {
  const result = {
    usage: {},
    stopReason: undefined,
    responseId: undefined,
    eventCount: 0,
    outputPreview: "",
  };
  const parsed = parseResponseBody(text, contentType);
  const events = parsed.events;
  result.message = parsed.message;

  const output = [];
  for (const event of events) {
    result.eventCount += 1;
    if (event.message?.usage) mergeUsage(result.usage, event.message.usage);
    if (event.usage) mergeUsage(result.usage, event.usage);
    if (event.id) result.responseId = event.id;
    if (event.message?.id) result.responseId = event.message.id;
    if (event.delta?.stop_reason) result.stopReason = event.delta.stop_reason;
    if (event.stop_reason) result.stopReason = event.stop_reason;
    const providerError = event.error || (event.type === "error" ? event : undefined);
    if (providerError) {
      result.error = {
        type: providerError.type === "error" ? providerError.error?.type : providerError.type,
        message: providerError.message || providerError.error?.message || "Provider returned an error",
      };
    }
    if (event.delta?.text) output.push(event.delta.text);
    if (Array.isArray(event.content)) {
      for (const block of event.content) if (block?.text) output.push(block.text);
    }
  }
  result.outputPreview = output.join("").slice(0, 500);
  if (!result.outputPreview && parsed.message?.content) {
    result.outputPreview = parsed.message.content.filter((block) => block.type === "text").map((block) => block.text).join("").slice(0, 500);
  }
  if (parsed.message?.usage) mergeUsage(result.usage, parsed.message.usage);
  result.stopReason ||= parsed.message?.stop_reason;
  result.responseId ||= parsed.message?.id;
  return result;
}

export function buildSignals(request, response) {
  const uncachedInput = response?.usage?.input_tokens || 0;
  const cacheRead = response?.usage?.cache_read_input_tokens || 0;
  const cacheCreated = response?.usage?.cache_creation_input_tokens || 0;
  const inputTokens = uncachedInput + cacheRead + cacheCreated || request.estimatedInputTokens || 0;
  const cacheEligible = inputTokens;
  const cacheHitRate = cacheEligible ? cacheRead / cacheEligible : 0;
  const signals = [
    {
      key: "context",
      label: "Context utilization",
      value: request.utilization,
      status: request.utilization < 0.5 ? "good" : request.utilization < 0.8 ? "warn" : "risk",
      detail: `${Math.round(request.utilization * 100)}% of the configured window`,
    },
    {
      key: "static",
      label: "Static overhead",
      value: request.staticShare,
      status: request.staticShare < 0.35 ? "good" : request.staticShare < 0.6 ? "warn" : "risk",
      detail: `${Math.round(request.staticShare * 100)}% system prompt and tool schemas`,
    },
    {
      key: "tool-results",
      label: "Tool-result share",
      value: request.toolResultShare,
      status: request.toolResultShare < 0.35 ? "good" : request.toolResultShare < 0.6 ? "warn" : "risk",
      detail: `${Math.round(request.toolResultShare * 100)}% returned by tools`,
    },
    {
      key: "cache",
      label: "Prompt cache hit",
      value: cacheHitRate,
      status: cacheEligible === 0 ? "neutral" : cacheHitRate > 0.5 ? "good" : cacheHitRate > 0.15 ? "warn" : "risk",
      detail: cacheEligible ? `${Math.round(cacheHitRate * 100)}% of cache-eligible input` : "No cache usage reported",
    },
  ];
  return { inputTokens, cacheRead, cacheCreated, cacheHitRate, signals };
}

export function safeParseJson(buffer) {
  if (!buffer?.length) return undefined;
  try {
    return JSON.parse(buffer.toString("utf8"));
  } catch {
    return undefined;
  }
}

export function capturedBody(buffer, truncated) {
  return {
    bytes: buffer.length,
    truncated,
    json: safeParseJson(buffer),
    text: safeParseJson(buffer) ? undefined : buffer.toString("utf8"),
    structuralBytes: jsonSize(safeParseJson(buffer)),
  };
}
