import test from "node:test";
import assert from "node:assert/strict";
import { analyzeRequest, analyzeResponse, buildSignals, normalizeBreakdownToActual } from "../src/analyzer.js";

test("analyzes Anthropic request context composition", () => {
  const analysis = analyzeRequest({
    model: "claude-test",
    system: "You are concise.",
    tools: [{ name: "read", description: "Read a file", input_schema: { type: "object" } }],
    messages: [
      { role: "user", content: "Inspect this project" },
      { role: "assistant", content: [{ type: "tool_use", name: "read", input: { path: "README.md" } }] },
      { role: "user", content: [{ type: "tool_result", content: "hello" }] },
    ],
  }, 1000);
  assert.equal(analysis.valid, true);
  assert.equal(analysis.model, "claude-test");
  assert.equal(analysis.messageCount, 3);
  assert.equal(analysis.toolCount, 1);
  assert.equal(analysis.toolCalls, 1);
  assert.equal(analysis.toolResults, 1);
  assert.ok(analysis.estimatedInputTokens > 0);
  assert.equal(analysis.breakdown.reduce((sum, item) => sum + item.tokens, 0), analysis.estimatedInputTokens);
});

test("normalizes context categories exactly to provider usage", () => {
  const estimated = analyzeRequest({
    system: "rules",
    tools: [{ name: "read", input_schema: { type: "object" } }],
    messages: [{ role: "user", content: "hello" }, { role: "assistant", content: [{ type: "thinking", thinking: "hmm" }] }],
  });
  const actual = normalizeBreakdownToActual(estimated, 3);
  assert.equal(actual.actualInputTokens, 3);
  assert.equal(actual.breakdown.reduce((sum, item) => sum + item.tokens, 0), 3);
  assert.ok(actual.breakdown.every((item) => item.tokens >= 0));
  assert.equal(actual.breakdownNormalized, true);
  const unclassified = normalizeBreakdownToActual(analyzeRequest(undefined), 12);
  assert.equal(unclassified.breakdown.reduce((sum, item) => sum + item.tokens, 0), 12);
});

test("extracts usage and text from an SSE response", () => {
  const body = [
    'data: {"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":42,"cache_read_input_tokens":10}}}',
    'data: {"type":"content_block_delta","delta":{"text":"Hello"}}',
    'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":7}}',
    "",
  ].join("\n");
  const response = analyzeResponse(body, "text/event-stream");
  assert.equal(response.responseId, "msg_1");
  assert.equal(response.usage.input_tokens, 42);
  assert.equal(response.usage.output_tokens, 7);
  assert.equal(response.outputPreview, "Hello");
  assert.equal(response.stopReason, "end_turn");
});

test("extracts structured provider errors", () => {
  const response = analyzeResponse(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Bad model" } }), "application/json");
  assert.deepEqual(response.error, { type: "invalid_request_error", message: "Bad model" });
});

test("builds explainable health signals", () => {
  const request = analyzeRequest({ system: "a", tools: [], messages: [{ role: "user", content: "hello" }] }, 1000);
  const signals = buildSignals(request, { usage: { input_tokens: 10, cache_read_input_tokens: 90 } });
  assert.equal(signals.signals.length, 4);
  assert.ok(signals.cacheHitRate > 0.5);
});
