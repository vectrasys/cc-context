import test from "node:test";
import assert from "node:assert/strict";
import { parseOptions } from "../src/options.js";

test("inherits an existing provider before overriding Claude Code", () => {
  const options = parseOptions([], { ANTHROPIC_BASE_URL: "https://gateway.example.test/anthropic" });
  assert.equal(options.upstream, "https://gateway.example.test/anthropic");
});

test("passes arguments after the separator to Claude Code", () => {
  const options = parseOptions(["--admin-port", "7000", "--", "--model", "claude-test"], {});
  assert.equal(options.adminPort, 7000);
  assert.deepEqual(options.claudeArgs, ["--model", "claude-test"]);
});
