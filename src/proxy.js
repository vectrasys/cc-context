import http from "node:http";
import https from "node:https";
import { analyzeRequest, analyzeResponse, buildSignals, normalizeBreakdownToActual, safeParseJson } from "./analyzer.js";
import { buildTimeline, modelContextWindow } from "./context.js";

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function joinedTarget(upstream, requestUrl) {
  const base = new URL(upstream.endsWith("/") ? upstream : `${upstream}/`);
  const relative = (requestUrl || "/").replace(/^\//, "");
  return new URL(relative, base);
}

function forwardedHeaders(headers, target) {
  const output = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!HOP_BY_HOP.has(key.toLowerCase()) && key.toLowerCase() !== "host" && value !== undefined) {
      output[key] = value;
    }
  }
  output.host = target.host;
  output["accept-encoding"] = "identity";
  return output;
}

function responseHeaders(headers) {
  const output = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!HOP_BY_HOP.has(key.toLowerCase()) && value !== undefined) output[key] = value;
  }
  return output;
}

function capture(chunks, chunk, state, limit) {
  state.total += chunk.length;
  if (state.captured >= limit) {
    state.truncated = true;
    return;
  }
  const remaining = limit - state.captured;
  chunks.push(chunk.subarray(0, remaining));
  state.captured += Math.min(chunk.length, remaining);
  if (chunk.length > remaining) state.truncated = true;
}

export async function startProxy({
  port = 4317,
  host = "127.0.0.1",
  upstream = "https://api.anthropic.com",
  store,
  captureLimit = 8 * 1024 * 1024,
  contextWindow = 200_000,
}) {
  if (!store) throw new Error("startProxy requires a traffic store");

  const server = http.createServer((clientRequest, clientResponse) => {
    const started = Date.now();
    const target = joinedTarget(upstream, clientRequest.url);
    const record = store.add({
      startedAt: new Date(started).toISOString(),
      method: clientRequest.method,
      path: clientRequest.url,
      upstream: target.origin,
      state: "request",
      requestBytes: 0,
      responseBytes: 0,
    });

    const requestChunks = [];
    const requestCapture = { total: 0, captured: 0, truncated: false };
    const responseChunks = [];
    const responseCapture = { total: 0, captured: 0, truncated: false };
    const transport = target.protocol === "https:" ? https : http;
    let responseEnded = false;

    const upstreamRequest = transport.request(
      target,
      {
        method: clientRequest.method,
        headers: forwardedHeaders(clientRequest.headers, target),
      },
      (upstreamResponse) => {
        const contentType = String(upstreamResponse.headers["content-type"] || "");
        clientResponse.writeHead(upstreamResponse.statusCode || 502, responseHeaders(upstreamResponse.headers));
        store.update(record.id, { status: upstreamResponse.statusCode, state: "response" });

        upstreamResponse.on("data", (chunk) => {
          const buffer = Buffer.from(chunk);
          capture(responseChunks, buffer, responseCapture, captureLimit);
          clientResponse.write(buffer);
        });
        upstreamResponse.on("end", () => {
          responseEnded = true;
          clientResponse.end();
          const responseBuffer = Buffer.concat(responseChunks);
          const responseAnalysis = analyzeResponse(responseBuffer.toString("utf8"), contentType);
          let requestAnalysis = store.get(record.id)?.analysis?.request || analyzeRequest(undefined, contextWindow);
          const usage = responseAnalysis.usage || {};
          const actualInputTokens = (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
          if (actualInputTokens) requestAnalysis = normalizeBreakdownToActual(requestAnalysis, actualInputTokens);
          const requestBody = store.get(record.id)?.request?.body;
          const completedAt = Date.now();
          const status = upstreamResponse.statusCode || 502;
          const failed = status >= 400 || Boolean(responseAnalysis.error);
          const providerError = responseAnalysis.error?.message || (failed ? `Provider returned HTTP ${status}` : undefined);
          store.update(record.id, {
            completedAt: new Date(completedAt).toISOString(),
            durationMs: completedAt - started,
            state: failed ? "error" : "complete",
            error: providerError,
            responseBytes: responseCapture.total,
            response: {
              contentType,
              truncated: responseCapture.truncated,
              body: safeParseJson(responseBuffer),
              text: contentType.includes("text") ? responseBuffer.toString("utf8") : undefined,
              analysis: responseAnalysis,
            },
            analysis: {
              request: requestAnalysis,
              signals: buildSignals(requestAnalysis, responseAnalysis),
              timeline: buildTimeline(requestBody, responseAnalysis.message),
            },
          });
        });
        upstreamResponse.on("error", (error) => {
          if (!clientResponse.destroyed) clientResponse.destroy(error);
        });
      },
    );

    upstreamRequest.setTimeout(120_000, () => upstreamRequest.destroy(new Error("upstream timeout")));
    upstreamRequest.on("error", (error) => {
      const completedAt = Date.now();
      if (!clientResponse.headersSent) {
        clientResponse.writeHead(502, { "content-type": "application/json" });
        clientResponse.end(JSON.stringify({ error: "cc-context upstream error", detail: error.message }));
      } else if (!clientResponse.destroyed) clientResponse.destroy(error);
      store.update(record.id, {
        completedAt: new Date(completedAt).toISOString(),
        durationMs: completedAt - started,
        state: "error",
        error: error.message,
      });
    });

    clientRequest.on("data", (chunk) => {
      const buffer = Buffer.from(chunk);
      capture(requestChunks, buffer, requestCapture, captureLimit);
      upstreamRequest.write(buffer);
    });
    clientRequest.on("end", () => {
      upstreamRequest.end();
      const requestBuffer = Buffer.concat(requestChunks);
      const body = safeParseJson(requestBuffer);
      const requestAnalysis = analyzeRequest(body, modelContextWindow(body?.model, contextWindow));
      store.update(record.id, {
        requestBytes: requestCapture.total,
        request: {
          contentType: String(clientRequest.headers["content-type"] || ""),
          truncated: requestCapture.truncated,
          body,
          text: body ? undefined : requestBuffer.toString("utf8"),
        },
        model: requestAnalysis.model,
        analysis: { request: requestAnalysis, timeline: buildTimeline(body) },
      });
    });
    clientRequest.on("aborted", () => {
      if (!responseEnded) upstreamRequest.destroy(new Error("client aborted"));
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  return {
    server,
    port: actualPort,
    origin: `http://${host}:${actualPort}`,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}
