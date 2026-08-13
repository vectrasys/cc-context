import test from "node:test";
import assert from "node:assert/strict";
import { TrafficStore } from "../src/store.js";
import { startAdmin } from "../src/admin.js";
import { analyzeRequest } from "../src/analyzer.js";

test("serves the dashboard and portable reports", async (t) => {
  const store = new TrafficStore();
  store.add({ startedAt: new Date().toISOString(), model: "claude-test", state: "complete", completedAt: new Date().toISOString() });
  const admin = await startAdmin({ port: 0, store, meta: { upstream: "https://api.example.test" } });
  t.after(() => admin.close());

  const dashboard = await fetch(admin.origin);
  assert.equal(dashboard.status, 200);
  assert.match(await dashboard.text(), /cc\/context/);

  const json = await fetch(`${admin.origin}/api/export/json`);
  assert.match(json.headers.get("content-disposition"), /cc-context/);
  assert.equal((await json.json()).summary.requests, 1);

  const html = await fetch(`${admin.origin}/api/export/html`);
  assert.match(await html.text(), /cc-context report/);
});

test("runs AI analysis asynchronously and caches it per harness", async (t) => {
  const body = { model: "claude-test", messages: [{ role: "user", content: "hello" }] };
  const store = new TrafficStore();
  const record = store.add({
    startedAt: new Date().toISOString(), state: "complete", completedAt: new Date().toISOString(),
    request: { body }, analysis: { request: analyzeRequest(body) },
    response: { analysis: { message: { role: "assistant", content: [{ type: "text", text: "hi" }], usage: { output_tokens: 1 } } } },
  });
  const values = {
    4: { snr_ratio: 0.8, zone: "green", summary: "Focused", recommendations: [] },
    5: { pollution_rate: 2, total_tool_result_tokens: 0, zone: "green", summary: "No tool output", recommendations: [] },
    7: { delegation_rate: 0, eligible_tasks: 0, zone: "green", summary: "No heavy tasks", recommendations: [] },
    9: { degradation_coefficient: 0, late_avg_quality: 4, zone: "green", summary: "Short session", recommendations: [] },
    11: { quality_score: 4, zone: "green", summary: "Clear", recommendations: [] },
  };
  const admin = await startAdmin({ port: 0, store, aiMetricRunner: async (id) => values[id] });
  t.after(() => admin.close());

  const started = await fetch(`${admin.origin}/api/requests/${record.id}/analyze`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ harness: "codex" }),
  });
  assert.equal(started.status, 202);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const detail = await fetch(`${admin.origin}/api/requests/${record.id}`).then((response) => response.json());
    if (detail.aiAnalyses?.codex?.status === "complete") {
      assert.equal(Object.keys(detail.aiAnalyses.codex.metrics).length, 5);
      assert.equal(detail.aiAnalyses.codex.metrics[4].displayValue, "80% signal");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail("analysis did not complete");
});
