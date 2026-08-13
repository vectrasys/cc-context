import test from "node:test";
import assert from "node:assert/strict";
import { reportCsv, reportHtml, reportMarkdown } from "../src/report.js";

const report = {
  generatedAt: "2026-01-01T00:00:00.000Z",
  session: { upstream: "http://provider.test" },
  summary: { requests: 1, inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, toolCalls: 1, averageDurationMs: 5, cacheHitRate: 0 },
  requests: [{
    id: "r1", startedAt: "2026-01-01T00:00:00.000Z", method: "POST", path: "/v1/messages", model: "test", status: 400, state: "error", durationMs: 5,
    error: "Unknown model",
    request: { body: { system: "rules", tools: [{ name: "Read" }], messages: [{ role: "assistant", content: [{ type: "thinking", thinking: "plan" }, { type: "tool_use", name: "Read", input: { path: "x" } }] }, { role: "user", content: [{ type: "tool_result", content: "value" }] }] } },
    response: { analysis: { usage: { input_tokens: 10, output_tokens: 2 }, message: { content: [{ type: "text", text: "done" }] } } },
    analysis: { request: { actualInputTokens: 10, toolCalls: 1 }, signals: { signals: [] } },
    aiAnalyses: {
      codex: { harness: "codex", status: "complete", metrics: { 4: { name: "Signal", zone: "red", summary: "noisy" } } },
      claude: { harness: "claude", status: "partial", metrics: { 5: { name: "Pollution", zone: "neutral", error: "timeout" } } },
    },
  }],
};

test("exports every AI harness and provider error", () => {
  const csv = reportCsv(report);
  assert.match(csv, /codex; claude|claude; codex/);
  assert.match(csv, /Unknown model/);
  assert.match(csv, /timeout/);
  const markdown = reportMarkdown(report);
  assert.match(markdown, /codex · complete/);
  assert.match(markdown, /claude · partial/);
  assert.match(markdown, /Unknown model/);
});

test("HTML report preserves thinking, tool calls and tool results", () => {
  const html = reportHtml(report);
  assert.match(html, /thinking/);
  assert.match(html, /tool call · Read/);
  assert.match(html, /tool result/);
  assert.match(html, /Provider error/);
  assert.match(html, /AI analysis · codex · complete/);
  assert.match(html, /AI analysis · claude · partial/);
});
