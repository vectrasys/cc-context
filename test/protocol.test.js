import test from "node:test";
import assert from "node:assert/strict";
import { parseSseEvents, reconstructResponse } from "../src/protocol.js";

test("reconstructs streamed text, thinking and tool calls", () => {
  const stream = [
    'data: {"type":"message_start","message":{"id":"m1","type":"message","role":"assistant","model":"claude-test","usage":{"input_tokens":12}}}',
    'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Consider it"}}',
    'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"Read","input":{}}}',
    'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"README.md\\"}"}}',
    'data: {"type":"content_block_start","index":2,"content_block":{"type":"text","text":""}}',
    'data: {"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"Done"}}',
    'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":9}}',
  ].join("\n\n");
  const response = reconstructResponse(parseSseEvents(stream));
  assert.equal(response.id, "m1");
  assert.equal(response.content[0].thinking, "Consider it");
  assert.deepEqual(response.content[1].input, { path: "README.md" });
  assert.equal(response.content[2].text, "Done");
  assert.equal(response.stop_reason, "tool_use");
  assert.equal(response.usage.output_tokens, 9);
});
