import test from "node:test";
import assert from "node:assert/strict";
import { analyzeRequest } from "../src/analyzer.js";
import { buildAnalysisTranscript, buildTimeline, modelContextWindow } from "../src/context.js";

test("builds an authoritative, bounded AI transcript", () => {
  const body = {
    model: "claude-test",
    system: "Follow the project rules",
    tools: [{ name: "Read", description: "Read a file", input_schema: { type: "object" } }],
    messages: [
      { role: "user", content: "Implement the inspector" },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read", input: { path: "a.js" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "x".repeat(1000) }] },
    ],
  };
  const record = {
    request: { body },
    analysis: { request: analyzeRequest(body, 200_000) },
    response: { analysis: { message: { content: [{ type: "text", text: "Implemented" }], usage: { output_tokens: 3 } } } },
  };
  const transcript = buildAnalysisTranscript(record, 1200);
  assert.match(transcript, /CONTEXT SIZE/);
  assert.match(transcript, /dynamic context/);
  assert.match(transcript, /chars trimmed from the middle/);
  assert.ok(transcript.length < 1400);
  assert.ok(buildTimeline(body, record.response.analysis.message).some((entry) => entry.type === "tool_result"));
  assert.equal(modelContextWindow("claude-opus-4-6"), 1_000_000);
});
