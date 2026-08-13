export function parseSseEvents(text) {
  const events = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      events.push(JSON.parse(payload));
    } catch {
      // Captures can end mid-event when the configured byte limit is reached.
    }
  }
  return events;
}

function parsePartialJson(parts) {
  const source = parts.join("");
  if (!source) return {};
  try {
    return JSON.parse(source);
  } catch {
    return { _cc_context_unparsed: source };
  }
}

export function reconstructResponse(events) {
  let start;
  let finish;
  const blocks = new Map();

  for (const event of events) {
    if (event?.type === "message_start") start = event.message;
    if (event?.type === "message_delta") finish = event;
    if (event?.type === "content_block_start") {
      blocks.set(event.index, {
        ...event.content_block,
        _text: [],
        _thinking: [],
        _json: [],
      });
    }
    if (event?.type === "content_block_delta") {
      const block = blocks.get(event.index);
      if (!block) continue;
      if (typeof event.delta?.text === "string") block._text.push(event.delta.text);
      if (typeof event.delta?.thinking === "string") block._thinking.push(event.delta.thinking);
      if (typeof event.delta?.partial_json === "string") block._json.push(event.delta.partial_json);
    }
  }

  if (!start) return undefined;
  const content = [...blocks.entries()].sort(([left], [right]) => left - right).map(([, block]) => {
    if (block.type === "text") return { type: "text", text: block._text.join("") || block.text || "" };
    if (block.type === "thinking" || block.type === "redacted_thinking") {
      return { type: block.type, thinking: block._thinking.join("") || block.thinking || "", signature: block.signature };
    }
    if (block.type === "tool_use" || block.type === "server_tool_use") {
      return { type: block.type, id: block.id || "", name: block.name || "", input: parsePartialJson(block._json) };
    }
    if (block.type === "web_search_tool_result") {
      return { type: block.type, tool_use_id: block.tool_use_id || "", content: block.content };
    }
    const { _text, _thinking, _json, ...unknown } = block;
    return unknown;
  });

  return {
    id: start.id,
    type: start.type || "message",
    role: start.role || "assistant",
    model: start.model,
    content,
    stop_reason: finish?.delta?.stop_reason ?? start.stop_reason ?? null,
    stop_sequence: finish?.delta?.stop_sequence ?? start.stop_sequence ?? null,
    usage: {
      ...(start.usage || {}),
      ...(finish?.usage || {}),
    },
  };
}

export function parseResponseBody(text, contentType = "") {
  if (contentType.includes("text/event-stream")) {
    const events = parseSseEvents(text);
    return { events, message: reconstructResponse(events) };
  }
  try {
    const body = JSON.parse(text);
    return { events: [body], message: body?.type === "message" ? body : undefined };
  } catch {
    return { events: [], message: undefined };
  }
}
