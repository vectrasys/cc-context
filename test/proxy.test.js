import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { TrafficStore } from "../src/store.js";
import { startProxy } from "../src/proxy.js";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

test("forwards streaming Messages API traffic and records analysis", async (t) => {
  const upstream = http.createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      assert.equal(JSON.parse(body).model, "claude-test");
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write('data: {"type":"message_start","message":{"id":"m1","usage":{"input_tokens":12}}}\n\n');
      response.end('data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}\n\n');
    });
  });
  const upstreamPort = await listen(upstream);
  const store = new TrafficStore();
  const proxy = await startProxy({ port: 0, upstream: `http://127.0.0.1:${upstreamPort}`, store });
  t.after(async () => {
    await proxy.close();
    await new Promise((resolve) => upstream.close(resolve));
  });

  const response = await fetch(`${proxy.origin}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-test", stream: true, messages: [{ role: "user", content: "hello" }] }),
  });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /message_delta/);
  await new Promise((resolve) => setImmediate(resolve));
  const [record] = store.list();
  assert.equal(record.state, "complete");
  assert.equal(record.model, "claude-test");
  assert.equal(record.response.analysis.usage.output_tokens, 3);
  assert.equal(store.summary().requests, 1);
});

test("records provider HTTP errors as failed requests", async (t) => {
  const upstream = http.createServer((_request, response) => {
    response.writeHead(400, { "content-type": "application/json" });
    response.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Unknown model" } }));
  });
  const upstreamPort = await listen(upstream);
  const store = new TrafficStore();
  const proxy = await startProxy({ port: 0, upstream: `http://127.0.0.1:${upstreamPort}`, store });
  t.after(async () => {
    await proxy.close();
    await new Promise((resolve) => upstream.close(resolve));
  });
  const response = await fetch(`${proxy.origin}/v1/messages`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "missing", messages: [{ role: "user", content: "hello" }] }),
  });
  assert.equal(response.status, 400);
  await response.text();
  await new Promise((resolve) => setImmediate(resolve));
  const [record] = store.list();
  assert.equal(record.state, "error");
  assert.equal(record.error, "Unknown model");
  assert.equal(record.response.analysis.error.type, "invalid_request_error");
  assert.equal(store.summary().errors, 1);
});
