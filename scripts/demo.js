import { TrafficStore } from "../src/store.js";
import { startAdmin } from "../src/admin.js";
import { analyzeRequest, buildSignals, normalizeBreakdownToActual } from "../src/analyzer.js";
import { buildTimeline } from "../src/context.js";

const store = new TrafficStore({ sessionId: "demo-session" });
const body = {
  model: "claude-sonnet-4-5",
  max_tokens: 8192,
  stream: true,
  system: [{ type: "text", text: "You are a careful coding agent. Inspect existing code before editing, keep changes focused, and verify the result." }],
  tools: [
    { name: "Read", description: "Read a file from the workspace", input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
    { name: "Bash", description: "Run a shell command", input_schema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } },
    { name: "Edit", description: "Apply a focused patch", input_schema: { type: "object", properties: { path: { type: "string" }, patch: { type: "string" } }, required: ["path", "patch"] } },
  ],
  messages: [
    { role: "user", content: "Add a compact health endpoint and cover it with a test." },
    { role: "assistant", content: [
      { type: "thinking", thinking: "I should inspect the server routing and existing test conventions first." },
      { type: "tool_use", id: "tool_1", name: "Read", input: { path: "src/server.js" } },
    ] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "tool_1", content: "export function createServer() {\n  // existing routes\n}\n" }] },
    { role: "assistant", content: [{ type: "tool_use", id: "tool_2", name: "Edit", input: { path: "src/server.js", patch: "Add GET /health returning { status: 'ok' }." } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "tool_2", content: "Patch applied successfully." }] },
  ],
};
const responseMessage = {
  id: "msg_demo_01", type: "message", role: "assistant", model: body.model, stop_reason: "end_turn",
  usage: { input_tokens: 624, cache_read_input_tokens: 18_420, cache_creation_input_tokens: 0, output_tokens: 286 },
  content: [{ type: "text", text: "Implemented `GET /health` and added a request-level test. The endpoint returns `{ status: \"ok\" }`; the full suite passes." }],
};
const requestAnalysis = normalizeBreakdownToActual(analyzeRequest(body, 200_000), 19_044);
const responseAnalysis = { message: responseMessage, usage: responseMessage.usage, stopReason: responseMessage.stop_reason, responseId: responseMessage.id, eventCount: 14, outputPreview: responseMessage.content[0].text };
store.add({
  startedAt: new Date(Date.now() - 48_000).toISOString(), completedAt: new Date(Date.now() - 46_736).toISOString(),
  method: "POST", path: "/v1/messages?beta=true", model: body.model, state: "complete", status: 200, durationMs: 1264,
  requestBytes: 31_820, responseBytes: 6_144, request: { contentType: "application/json", body, truncated: false },
  response: { contentType: "text/event-stream", analysis: responseAnalysis, truncated: false, text: "data: …" },
  analysis: { request: requestAnalysis, signals: buildSignals(requestAnalysis, responseAnalysis), timeline: buildTimeline(body, responseMessage) },
  aiAnalyses: { codex: { harness: "codex", status: "complete", completed: 5, total: 5, metrics: {
    4: { metricId: 4, name: "Signal / Noise", displayValue: "84% signal", zone: "green", summary: "The context stays tightly focused on the endpoint and its test.", recommendations: ["Keep broad repository searches out of the main context."] },
    5: { metricId: 5, name: "Context Pollution", displayValue: "3.2% stale", zone: "green", summary: "Tool results are short and still support the active change.", recommendations: [] },
    7: { metricId: 7, name: "Delegation Ratio", displayValue: "n/a", zone: "neutral", summary: "No task was large enough to require delegation.", recommendations: [] },
    9: { metricId: 9, name: "Response Quality", displayValue: "4.6 / 5 · no trend", zone: "neutral", summary: "The final response is specific and supported, but the session is too short for a trend.", recommendations: [] },
    11: { metricId: 11, name: "Instruction Quality", displayValue: "4.4 / 5", zone: "green", summary: "Instructions are concise, testable, and internally consistent.", recommendations: ["Add an explicit security expectation for public endpoints."] },
  } } },
});

for (const [minutes, model, status, tokens] of [[3, "claude-haiku-4-5", 200, 4210], [8, "claude-opus-4-6", 429, 86_204]]) {
  const requestBody = {
    model,
    stream: true,
    system: "You are a precise debugging assistant. Base conclusions on captured evidence.",
    messages: [{ role: "user", content: status >= 400 ? "Explain why this provider request failed." : "Summarize the failing test output." }],
  };
  const analysis = normalizeBreakdownToActual(analyzeRequest(requestBody, model.includes("4-6") ? 1_000_000 : 200_000), tokens);
  const providerError = status >= 400 ? { type: "rate_limit_error", message: "Provider rate limit reached. Retry after 42 seconds." } : undefined;
  store.add({
    startedAt: new Date(Date.now() - minutes * 60_000).toISOString(), completedAt: new Date(Date.now() - minutes * 60_000 + 740).toISOString(),
    method: "POST", path: "/v1/messages", model, state: status >= 400 ? "error" : "complete", status, durationMs: 740,
    request: { contentType: "application/json", body: requestBody, truncated: false },
    analysis: { request: analysis, signals: buildSignals(analysis, { usage: { input_tokens: tokens } }), timeline: buildTimeline(requestBody) },
    response: { contentType: status >= 400 ? "application/json" : "text/event-stream", analysis: { usage: { input_tokens: tokens, output_tokens: status >= 400 ? 0 : 94 }, error: providerError } },
    error: providerError?.message,
  });
}

// Keep the feature-rich request at the top of the newest-first sidebar.
store.records = [store.records[1], store.records[2], store.records[0]];

const admin = await startAdmin({ port: Number(process.env.PORT || 7331), store, meta: { upstream: "https://api.anthropic.com", proxyOrigin: "http://127.0.0.1:4317", demo: true } });
console.log(`cc-context demo: ${admin.origin}`);
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, async () => { await admin.close(); process.exit(0); });
