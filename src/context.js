import { estimateTokens } from "./analyzer.js";

const MODEL_LIMITS = [
  ["claude-fable-5", 1_000_000], ["claude-mythos", 1_000_000], ["claude-opus-5", 1_000_000],
  ["claude-opus-4-8", 1_000_000], ["claude-opus-4-7", 1_000_000], ["claude-opus-4-6", 1_000_000],
  ["claude-sonnet-5", 1_000_000], ["claude-sonnet-4-6", 1_000_000],
];

export function modelContextWindow(model, fallback = 200_000) {
  const id = String(model || "").toLowerCase();
  return MODEL_LIMITS.find(([pattern]) => id.includes(pattern))?.[1] || fallback;
}

export function contentBlocks(content) {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? content : content ? [content] : [];
}

export function blockTokens(block) {
  if (!block) return 0;
  if (block.type === "image") return 1600;
  if (block.type === "tool_result" && Array.isArray(block.content)) {
    return block.content.reduce((sum, nested) => sum + blockTokens(nested), 0);
  }
  if (block.type === "tool_result") return estimateTokens(block.content);
  if (block.type === "tool_use" || block.type === "server_tool_use") {
    return estimateTokens(block.name) + estimateTokens(block.input);
  }
  if (block.type === "thinking" || block.type === "redacted_thinking") return estimateTokens(block.thinking);
  return estimateTokens(block.text ?? block.content ?? block);
}

export function buildTimeline(body, responseMessage) {
  if (!body || typeof body !== "object") return [];
  const entries = [];
  const push = (type, label, tokens, messageIndex, block) => {
    if (tokens > 0) entries.push({ index: entries.length, type, label, tokens, messageIndex, block });
  };
  const system = contentBlocks(body.system);
  push("system", "System prompt", system.reduce((sum, block) => sum + blockTokens(block), 0), -2);
  const tools = Array.isArray(body.tools) ? body.tools : [];
  push("tools", `Tool definitions (${tools.length})`, tools.reduce((sum, tool) => sum + estimateTokens(tool), 0), -3);
  for (const [messageIndex, message] of (body.messages || []).entries()) {
    for (const block of contentBlocks(message.content)) {
      const type = block.type === "tool_use" || block.type === "server_tool_use" ? "tool_use"
        : block.type === "tool_result" ? "tool_result"
          : block.type === "thinking" || block.type === "redacted_thinking" ? "thinking"
            : message.role === "user" ? "user" : message.role === "assistant" ? "assistant" : "harness";
      const preview = type === "thinking" ? "Thinking"
        : type === "tool_result" ? "Tool result"
          : block.text || block.name || message.role;
      push(type, type === "tool_use" ? `Tool call · ${block.name}` : String(preview).replace(/\s+/g, " ").slice(0, 72), blockTokens(block), messageIndex, block);
    }
  }
  for (const block of contentBlocks(responseMessage?.content)) {
    const label = block.type === "tool_use" ? `Response tool call · ${block.name}` : "Response";
    push("response", label, blockTokens(block), -1, block);
  }
  return entries;
}

function transcriptBlock(head, body) {
  return { head, body: typeof body === "string" ? body : JSON.stringify(body) };
}

function fitTranscript(blocks, budget) {
  const total = blocks.reduce((sum, block) => sum + block.head.length + block.body.length, 0);
  if (total <= budget) return blocks.map((block) => block.head + block.body).join("\n\n");
  const overhead = blocks.reduce((sum, block) => sum + block.head.length, 0);
  let remaining = Math.max(0, budget - overhead);
  let left = blocks.length;
  const allowance = new Map();
  for (const block of [...blocks].sort((a, b) => a.body.length - b.body.length)) {
    const take = Math.min(block.body.length, Math.floor(remaining / Math.max(1, left)));
    allowance.set(block, take);
    remaining -= take;
    left -= 1;
  }
  return blocks.map((block) => {
    const limit = allowance.get(block) || 0;
    if (block.body.length <= limit) return block.head + block.body;
    const half = Math.floor(limit / 2);
    const removed = block.body.length - half * 2;
    return `${block.head}${block.body.slice(0, half)}\n…[${removed} chars trimmed from the middle]…\n${block.body.slice(-half)}`;
  }).join("\n\n");
}

export function buildAnalysisTranscript(record, budget = 600_000) {
  const body = record?.request?.body;
  if (!body) return "";
  const analysis = record.analysis?.request || {};
  const response = record.response?.analysis?.message;
  const categories = analysis.breakdown || [];
  const staticTokens = categories.filter((item) => ["system", "tools"].includes(item.key)).reduce((sum, item) => sum + item.tokens, 0);
  const dynamicTokens = Math.max(0, (analysis.estimatedInputTokens || 0) - staticTokens);
  const header = [
    "[CONTEXT SIZE — authoritative, use these numbers]",
    `total context in this request: ${analysis.actualInputTokens || analysis.estimatedInputTokens || 0} tokens (model window ${analysis.contextWindow || 0})`,
    `static overhead (system prompt + tool definitions): ${staticTokens} tokens`,
    `dynamic context (messages, tool calls, tool results, thinking): ${dynamicTokens} tokens`,
    `assistant response for this turn (output, not input): ${response?.usage?.output_tokens || 0} tokens`,
    `breakdown: ${categories.map((item) => `${item.label.toLowerCase()} ${item.tokens}`).join(", ")}`,
    "Use these totals rather than the transcript length for ratios and densities.",
  ].join("\n");
  const blocks = [];
  for (const block of contentBlocks(body.system)) blocks.push(transcriptBlock("[SYSTEM]\n", block.text ?? block));
  if (body.tools?.length) blocks.push(transcriptBlock(`[TOOLS] ${body.tools.length} tools loaded\n`, body.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.input_schema }))));
  for (const [index, message] of (body.messages || []).entries()) {
    for (const block of contentBlocks(message.content)) {
      const suffix = block.type === "text" ? "text" : block.type;
      const value = block.text ?? block.thinking ?? block.content ?? block.input ?? block;
      blocks.push(transcriptBlock(`[TURN ${index}] ${message.role}/${suffix}${block.name ? ` ${block.name}` : ""}:\n`, value));
    }
  }
  for (const block of contentBlocks(response?.content)) {
    const value = block.text ?? block.thinking ?? block.input ?? block;
    blocks.push(transcriptBlock(`[RESPONSE] assistant/${block.type}${block.name ? ` ${block.name}` : ""}:\n`, value));
  }
  return `${header}\n\n${fitTranscript(blocks, Math.max(0, budget - header.length - 2))}`;
}
