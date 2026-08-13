import test from "node:test";
import assert from "node:assert/strict";
import { runCli } from "../src/ai.js";

test("surfaces concise structured CLI diagnostics", async () => {
  const envelope = JSON.stringify({ result: "You've hit your session limit", api_error_status: 429 });
  await assert.rejects(
    runCli(process.execPath, ["-e", `process.stderr.write(${JSON.stringify(envelope)});process.exit(1)`], "", process.env),
    /analyzer failed.*session limit.*HTTP 429/,
  );
});

test("enforces a per-process analyzer timeout", async () => {
  await assert.rejects(
    runCli(process.execPath, ["-e", "setTimeout(()=>{},10000)"], "", process.env, { timeoutMs: 20 }),
    /timed out after 0s/,
  );
});
