import test from "node:test";
import assert from "node:assert/strict";
import { DASHBOARD_HTML } from "../src/ui.js";

test("dashboard exposes accessible requests, tabs and mobile exports", () => {
  assert.match(DASHBOARD_HTML, /<button type="button" class="request/);
  assert.match(DASHBOARD_HTML, /role="tablist"/);
  assert.match(DASHBOARD_HTML, /class="mobile-exports"/);
  assert.match(DASHBOARD_HTML, /id="clear"/);
  assert.match(DASHBOARD_HTML, /id="cancelAnalysis"/);
  assert.match(DASHBOARD_HTML, /retryMetric/);
  assert.match(DASHBOARD_HTML, /history\[historyMode/);
});
