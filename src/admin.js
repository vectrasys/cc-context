import http from "node:http";
import { DASHBOARD_HTML } from "./ui.js";
import { reportCsv, reportHtml, reportJson, reportMarkdown } from "./report.js";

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
  };
}

export async function startAdmin({ port = 4318, host = "127.0.0.1", store, meta = {} }) {
  if (!store) throw new Error("startAdmin requires a traffic store");
  const clients = new Set();
  const notify = (event) => {
    const data = `data: ${JSON.stringify({ type: event.type, id: event.record?.id })}\n\n`;
    for (const client of clients) client.write(data);
  };
  store.on("change", notify);

  const server = http.createServer((request, response) => {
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
      send(response, 200, JSON.stringify({ sessionId: store.sessionId, startedAt: store.startedAt, ...meta }));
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
      store.off("change", notify);
      for (const client of clients) client.end();
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}
