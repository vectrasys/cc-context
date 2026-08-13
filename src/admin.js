import http from "node:http";
import { DASHBOARD_HTML } from "./ui.js";
import { reportCsv, reportHtml, reportJson, reportMarkdown } from "./report.js";
import { AI_METRICS, analyzeMetric, analyzeRecord } from "./ai.js";

function send(response, status, body, type = "application/json; charset=utf-8", headers = {}) {
  response.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers,
  });
  response.end(body);
}

function compact(record) {
  return {
    id: record.id,
    startedAt: record.startedAt,
    completedAt: record.completedAt,
    method: record.method,
    path: record.path,
    model: record.model,
    state: record.state,
    status: record.status,
    durationMs: record.durationMs,
    requestBytes: record.requestBytes,
    responseBytes: record.responseBytes,
    error: record.error,
    analysis: record.analysis,
    response: record.response ? { analysis: record.response.analysis } : undefined,
    aiAnalyses: record.aiAnalyses,
  };
}

function readJson(request, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("request body too large"));
        request.destroy();
      } else chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(new Error("invalid JSON body"));
      }
    });
    request.on("error", reject);
  });
}

export async function startAdmin({ port = 4318, host = "127.0.0.1", store, meta = {}, aiOptions = {}, aiMetricRunner = analyzeMetric }) {
  if (!store) throw new Error("startAdmin requires a traffic store");
  const clients = new Set();
  const jobs = new Map();
  const notify = (event) => {
    const data = `data: ${JSON.stringify({ type: event.type, id: event.record?.id })}\n\n`;
    for (const client of clients) client.write(data);
  };
  store.on("change", notify);

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url || "/", `http://${request.headers.host || host}`);
    if (request.method === "GET" && url.pathname === "/") {
      send(response, 200, DASHBOARD_HTML, "text/html; charset=utf-8", {
        "content-security-policy": "default-src 'self'; img-src 'self' data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'",
      });
      return;
    }
    if (request.method === "GET" && url.pathname === "/favicon.ico") {
      send(response, 204, "", "image/x-icon");
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/meta") {
      send(response, 200, JSON.stringify({ sessionId: store.sessionId, startedAt: store.startedAt, aiMetrics: AI_METRICS, ...meta }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/requests") {
      send(response, 200, JSON.stringify({ summary: store.summary(), requests: store.list().map(compact) }));
      return;
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/requests/")) {
      const record = store.get(url.pathname.slice("/api/requests/".length));
      send(response, record ? 200 : 404, JSON.stringify(record || { error: "request not found" }));
      return;
    }
    const analysisMatch = url.pathname.match(/^\/api\/requests\/([^/]+)\/analyze$/);
    if (request.method === "POST" && analysisMatch) {
      const record = store.get(analysisMatch[1]);
      if (!record) {
        send(response, 404, JSON.stringify({ error: "request not found" }));
        return;
      }
      if (!record.request?.body) {
        send(response, 409, JSON.stringify({ error: "request body is unavailable" }));
        return;
      }
      let body;
      try {
        body = await readJson(request);
      } catch (error) {
        send(response, 400, JSON.stringify({ error: error.message }));
        return;
      }
      const harness = body.harness || "codex";
      if (!["codex", "claude"].includes(harness)) {
        send(response, 400, JSON.stringify({ error: "harness must be codex or claude" }));
        return;
      }
      const current = record.aiAnalyses?.[harness];
      const jobKey = `${record.id}:${harness}`;
      if (jobs.has(jobKey) || current?.status === "running") {
        send(response, 202, JSON.stringify(current));
        return;
      }
      const metricId = body.metricId == null ? undefined : Number(body.metricId);
      if (metricId != null && !AI_METRICS[metricId]) {
        send(response, 400, JSON.stringify({ error: "unknown AI metric" }));
        return;
      }
      if (current?.status === "complete" && !body.force && metricId == null) {
        send(response, 200, JSON.stringify(current));
        return;
      }
      const metricIds = metricId == null ? Object.keys(AI_METRICS).map(Number) : [metricId];
      const controller = new AbortController();
      const metrics = metricId == null ? {} : { ...(current?.metrics || {}) };
      const analysis = {
        harness,
        status: "running",
        completed: Object.keys(metrics).filter((id) => !metrics[id]?.error).length,
        total: Object.keys(AI_METRICS).length,
        runCompleted: 0,
        runTotal: metricIds.length,
        active: [],
        metrics,
        startedAt: new Date().toISOString(),
      };
      const persist = () => {
        const owner = jobs.get(jobKey);
        if (owner && owner.controller !== controller) return;
        store.update(record.id, { aiAnalyses: { ...(store.get(record.id)?.aiAnalyses || {}), [harness]: { ...analysis, metrics: { ...analysis.metrics } } } });
      };
      jobs.set(jobKey, { controller });
      persist();
      void analyzeRecord(record, {
        ...aiOptions,
        harness,
        runner: aiMetricRunner,
        metricIds,
        signal: controller.signal,
        onProgress(progress) {
          Object.assign(analysis.metrics, progress.metrics);
          analysis.runCompleted = progress.completed;
          analysis.active = progress.active;
          analysis.completed = Object.values(analysis.metrics).filter((item) => !item.error).length;
          persist();
        },
      }).then((newMetrics) => {
        Object.assign(analysis.metrics, newMetrics);
        const failed = Object.values(analysis.metrics).filter((item) => item.error).length;
        Object.assign(analysis, {
          status: failed ? "partial" : "complete",
          failed,
          completed: Object.values(analysis.metrics).filter((item) => !item.error).length,
          active: [],
          completedAt: new Date().toISOString(),
        });
        persist();
      }).catch((error) => {
        Object.assign(analysis, { status: controller.signal.aborted ? "cancelled" : "error", error: error.message, active: [], completedAt: new Date().toISOString() });
        persist();
      }).finally(() => {
        if (jobs.get(jobKey)?.controller === controller) jobs.delete(jobKey);
      });
      send(response, 202, JSON.stringify(analysis));
      return;
    }
    const cancelMatch = url.pathname.match(/^\/api\/requests\/([^/]+)\/analyze\/([^/]+)$/);
    if (request.method === "DELETE" && cancelMatch) {
      const harness = decodeURIComponent(cancelMatch[2]);
      const job = jobs.get(`${cancelMatch[1]}:${harness}`);
      if (!job) {
        send(response, 404, JSON.stringify({ error: "analysis is not running" }));
        return;
      }
      job.controller.abort(new Error("Analysis cancelled by user"));
      send(response, 202, JSON.stringify({ status: "cancelling" }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/stream") {
      response.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      response.write(`data: ${JSON.stringify({ type: "ready" })}\n\n`);
      clients.add(response);
      request.on("close", () => clients.delete(response));
      return;
    }
    if (request.method === "DELETE" && url.pathname === "/api/requests") {
      for (const job of jobs.values()) job.controller.abort(new Error("Analysis cancelled because requests were cleared"));
      store.clear();
      send(response, 204, "");
      return;
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/export/")) {
      const format = url.pathname.slice("/api/export/".length);
      const report = store.report(meta);
      const exporters = {
        json: [reportJson, "application/json; charset=utf-8", "json"],
        csv: [reportCsv, "text/csv; charset=utf-8", "csv"],
        md: [reportMarkdown, "text/markdown; charset=utf-8", "md"],
        html: [reportHtml, "text/html; charset=utf-8", "html"],
      };
      const exporter = exporters[format];
      if (!exporter) {
        send(response, 404, JSON.stringify({ error: "unknown export format" }));
        return;
      }
      send(response, 200, exporter[0](report), exporter[1], {
        "content-disposition": `attachment; filename="cc-context-${store.sessionId.slice(0, 8)}.${exporter[2]}"`,
      });
      return;
    }
    send(response, 404, JSON.stringify({ error: "not found" }));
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
    close: () => new Promise((resolve, reject) => {
      for (const job of jobs.values()) job.controller.abort(new Error("Analysis cancelled because the server stopped"));
      store.off("change", notify);
      for (const client of clients) client.end();
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}
