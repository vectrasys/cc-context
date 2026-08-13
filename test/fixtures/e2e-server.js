import http from "node:http";
import { once } from "node:events";
import { TrafficStore } from "../../src/store.js";
import { startAdmin } from "../../src/admin.js";
import { startProxy } from "../../src/proxy.js";

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}

const attempts = new Map();
async function aiRunner(id, _transcript, _harness, { signal }) {
  await delay(2500, signal);
  const count = (attempts.get(id) || 0) + 1;
  attempts.set(id, count);
  if (id === 5 && count === 1) throw new Error("Synthetic analyzer failed: quota exhausted");
  const base = { zone: "green", summary: `Synthetic metric ${id} passed`, recommendations: [] };
  if (id === 4) return { ...base, snr_ratio: 0.82 };
  if (id === 5) return { ...base, pollution_rate: 2, total_tool_result_tokens: 200 };
  if (id === 7) return { ...base, delegation_rate: 75, eligible_tasks: 4 };
  if (id === 9) return { ...base, late_avg_quality: 4.5 };
  return { ...base, quality_score: 4.6 };
}

const provider = http.createServer((request, response) => {
  if (request.url?.includes("error")) {
    response.writeHead(400, { "content-type": "application/json" });
    response.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Synthetic provider rejected the model" } }));
    return;
  }
  if (request.url?.includes("json")) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ id: "json-1", type: "message", role: "assistant", stop_reason: "end_turn", usage: { input_tokens: 38, output_tokens: 4 }, content: [{ type: "text", text: "JSON response" }] }));
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.write('data: {"type":"message_start","message":{"id":"sse-1","role":"assistant","usage":{"input_tokens":38}}}\n\n');
  response.write('data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n');
  response.write('data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Synthetic plan"}}\n\n');
  response.write('data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"Read","input":{}}}\n\n');
  response.write('data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"README.md\\"}"}}\n\n');
  response.write('data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":9}}\n\n');
  response.end('data: {"type":"message_stop"}\n\n');
});
provider.listen(0, "127.0.0.1");
await once(provider, "listening");
const providerPort = provider.address().port;
const store = new TrafficStore({ sessionId: "e2e-session" });
const proxy = await startProxy({ port: Number(process.env.PROXY_PORT || 7442), upstream: `http://127.0.0.1:${providerPort}`, store });
const admin = await startAdmin({
  port: Number(process.env.ADMIN_PORT || 7441),
  store,
  meta: { upstream: `http://127.0.0.1:${providerPort}`, proxyOrigin: proxy.origin, e2e: true },
  aiMetricRunner: aiRunner,
});
console.log(JSON.stringify({ admin: admin.origin, proxy: proxy.origin, provider: `http://127.0.0.1:${providerPort}` }));

async function close() {
  await Promise.allSettled([admin.close(), proxy.close(), new Promise((resolve) => provider.close(resolve))]);
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, async () => { await close(); process.exit(0); });
