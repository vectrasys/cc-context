import test from "node:test";
import assert from "node:assert/strict";
import { TrafficStore } from "../src/store.js";
import { startAdmin } from "../src/admin.js";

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
