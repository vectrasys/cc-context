function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

function analyses(record) {
  return Object.values(record.aiAnalyses || {}).sort((a, b) => String(a.harness).localeCompare(String(b.harness)));
}

function metricRisks(items) {
  return items.flatMap((analysis) => Object.values(analysis.metrics || {})
    .filter((metric) => metric.zone === "red")
    .map((metric) => `${analysis.harness}: ${metric.name}`));
}

function metricErrors(items) {
  return items.flatMap((analysis) => Object.values(analysis.metrics || {})
    .filter((metric) => metric.error)
    .map((metric) => `${analysis.harness}: ${metric.name}: ${metric.error}`));
}

function contentBlocks(content) {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? content : content ? [content] : [];
}

function reportBlock(block) {
  const type = block?.type || "unknown";
  if (type === "text") return `<div class="block text"><small>text</small>${escapeHtml(block.text)}</div>`;
  if (type === "thinking" || type === "redacted_thinking") return `<div class="block thinking"><small>thinking</small>${escapeHtml(block.thinking || "Redacted thinking")}</div>`;
  if (type === "tool_use" || type === "server_tool_use") return `<div class="block tool"><small>tool call · ${escapeHtml(block.name)}</small><pre>${escapeHtml(JSON.stringify(block.input || {}, null, 2))}</pre></div>`;
  if (type === "tool_result") return `<div class="block result"><small>tool result${block.is_error ? " · error" : ""}</small><pre>${escapeHtml(typeof block.content === "string" ? block.content : JSON.stringify(block.content, null, 2))}</pre></div>`;
  return `<div class="block"><small>${escapeHtml(type)}</small><pre>${escapeHtml(JSON.stringify(block, null, 2))}</pre></div>`;
}

function reportConversation(record) {
  const body = record.request?.body || {};
  const sections = [];
  if (body.system) sections.push(`<h5>System prompt</h5>${contentBlocks(body.system).map(reportBlock).join("")}`);
  if (body.tools?.length) sections.push(`<h5>Tool definitions (${body.tools.length})</h5>${body.tools.map((tool) => `<div class="block tool"><small>${escapeHtml(tool.name)}</small><pre>${escapeHtml(JSON.stringify(tool, null, 2))}</pre></div>`).join("")}`);
  for (const [index, message] of (body.messages || []).entries()) {
    sections.push(`<h5>Turn ${index + 1} · ${escapeHtml(message.role)}</h5>${contentBlocks(message.content).map(reportBlock).join("")}`);
  }
  const response = record.response?.analysis?.message;
  if (response) sections.push(`<h5>Provider response</h5>${contentBlocks(response.content).map(reportBlock).join("")}`);
  return sections.join("");
}

export function reportJson(report) {
  return JSON.stringify(report, null, 2);
}

export function reportCsv(report) {
  const header = ["started_at", "method", "path", "model", "status", "duration_ms", "input_tokens", "output_tokens", "cache_read_tokens", "tool_calls", "ai_harnesses", "ai_statuses", "ai_risks", "ai_errors", "provider_error"];
  const rows = report.requests.map((record) => {
    const usage = record.response?.analysis?.usage || {};
    const request = record.analysis?.request || {};
    const ai = analyses(record);
    return [
      record.startedAt,
      record.method,
      record.path,
      record.model,
      record.status,
      record.durationMs,
      request.actualInputTokens || usage.input_tokens || request.estimatedInputTokens,
      usage.output_tokens,
      usage.cache_read_input_tokens,
      request.toolCalls,
      ai.map((item) => item.harness).join("; "),
      ai.map((item) => `${item.harness}: ${item.status}`).join("; "),
      metricRisks(ai).join("; "),
      metricErrors(ai).join("; "),
      record.error,
    ].map(csvCell).join(",");
  });
  return [header.map(csvCell).join(","), ...rows].join("\n");
}

export function reportMarkdown(report) {
  const summary = report.summary;
  const aiLines = [];
  const lines = [
    "# cc-context report",
    "",
    `Generated: ${report.generatedAt}`,
    `Upstream: ${report.session.upstream || "—"}`,
    "",
    "## Summary",
    "",
    `- Requests: ${summary.requests}`,
    `- Input tokens: ${summary.inputTokens}`,
    `- Output tokens: ${summary.outputTokens}`,
    `- Cache read tokens: ${summary.cacheReadTokens}`,
    `- Tool calls: ${summary.toolCalls}`,
    `- Average latency: ${summary.averageDurationMs} ms`,
    "",
    "## Requests",
    "",
    "| Time | Model | Status | Input | Output | Tools | AI risks | Error | Latency |",
    "|---|---|---:|---:|---:|---:|---|---|---:|",
  ];
  for (const record of report.requests) {
    const usage = record.response?.analysis?.usage || {};
    const request = record.analysis?.request || {};
    const ai = analyses(record);
    const risks = metricRisks(ai).join(", ") || "—";
    lines.push(`| ${record.startedAt} | ${record.model || "—"} | ${record.status || "—"} | ${request.actualInputTokens || usage.input_tokens || request.estimatedInputTokens || 0} | ${usage.output_tokens || 0} | ${request.toolCalls || 0} | ${risks} | ${String(record.error || "—").replaceAll("|", "\\|")} | ${record.durationMs || 0} ms |`);
    for (const analysis of ai) {
      aiLines.push("", `### ${record.model || record.id} · ${analysis.harness} · ${analysis.status}`, "");
      for (const metric of Object.values(analysis.metrics || {})) {
        aiLines.push(`- **${metric.name || `Metric ${metric.metricId}`}** (${metric.displayValue || metric.zone || "—"}): ${metric.summary || metric.error || "—"}`);
      }
    }
  }
  if (aiLines.length) lines.push("", "## AI analysis", ...aiLines);
  return `${lines.join("\n")}\n`;
}

export function reportHtml(report) {
  const rows = report.requests.map((record) => {
    const usage = record.response?.analysis?.usage || {};
    const request = record.analysis?.request || {};
    const signals = record.analysis?.signals?.signals || [];
    const ai = analyses(record);
    return `<article class="request">
      <div class="request-head"><strong>${escapeHtml(record.model || record.path)}</strong><span class="status">${escapeHtml(record.status || record.state)}</span></div>
      <div class="metrics"><span>Input <b>${request.actualInputTokens || usage.input_tokens || request.estimatedInputTokens || 0}</b></span><span>Output <b>${usage.output_tokens || 0}</b></span><span>Tools <b>${request.toolCalls || 0}</b></span><span>Latency <b>${record.durationMs || 0}ms</b></span></div>
      <div class="signals">${signals.map((signal) => `<span class="${escapeHtml(signal.status)}">${escapeHtml(signal.label)} · ${escapeHtml(signal.detail)}</span>`).join("")}</div>
      ${record.error ? `<div class="provider-error"><strong>Provider error</strong><p>${escapeHtml(record.error)}</p></div>` : ""}
      ${ai.map((analysis) => `<h4>AI analysis · ${escapeHtml(analysis.harness)} · ${escapeHtml(analysis.status)}</h4><div class="ai">${Object.values(analysis.metrics || {}).map((metric) => `<div class="ai-card ${escapeHtml(metric.zone)}"><strong>${escapeHtml(metric.name)}</strong><b>${escapeHtml(metric.displayValue || metric.zone)}</b><p>${escapeHtml(metric.summary || metric.error)}</p></div>`).join("")}</div>`).join("")}
      <details><summary>Conversation and tool activity</summary>${reportConversation(record)}</details>
      <details><summary>Captured request</summary><pre>${escapeHtml(JSON.stringify(record.request?.body, null, 2))}</pre></details>
    </article>`;
  }).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>cc-context report</title><style>
  :root{color-scheme:dark;font-family:Inter,ui-sans-serif,system-ui;background:#090b10;color:#edf0f7}body{max-width:1100px;margin:auto;padding:48px 24px;background:radial-gradient(circle at 20% 0,#15263c 0,transparent 35%)}h1{font-size:42px;letter-spacing:-.05em;margin-bottom:4px}.muted{color:#9099aa}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:32px 0}.card,.request{background:#11151d;border:1px solid #252c39;border-radius:16px;padding:18px}.card b{display:block;font-size:28px;margin-top:8px}.request{margin:12px 0}.request-head{display:flex;justify-content:space-between}.status{color:#8bd5ca}.metrics,.signals{display:flex;gap:10px;flex-wrap:wrap;margin-top:15px}.metrics span,.signals span{background:#181e29;border-radius:999px;padding:7px 11px;font-size:13px}.signals .good,.ai-card.green{color:#8bd5ca}.signals .warn,.ai-card.yellow{color:#eed49f}.signals .risk,.ai-card.red{color:#ed8796}.ai{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px}.ai-card{border:1px solid #252c39;border-radius:10px;padding:12px}.ai-card b{display:block;margin-top:6px}.ai-card p{color:#aab2c0;font-size:12px}.provider-error{margin-top:14px;border:1px solid #743746;border-radius:10px;background:#241218;padding:12px;color:#ff9caa}.block{margin:8px 0;border:1px solid #2a3342;border-radius:8px;padding:10px;color:#cbd3df;white-space:pre-wrap}.block small{display:block;margin-bottom:7px;color:#8994a5;text-transform:uppercase}.block.thinking{border-color:#594263}.block.tool{border-color:#3d4a72}.block.result{border-color:#2a5c61}h5{color:#aeb8c8}summary{cursor:pointer;margin-top:16px;color:#9db7e7}pre{overflow:auto;white-space:pre-wrap;font-size:12px;color:#bdc6d8;border-left:2px solid #3a86ff;padding-left:14px}</style></head><body>
  <p class="muted">LOCAL CLAUDE CODE OBSERVABILITY</p><h1>cc/context</h1><p class="muted">Generated ${escapeHtml(report.generatedAt)} · ${escapeHtml(report.session.upstream || "")}</p>
  <section class="cards"><div class="card">Requests<b>${report.summary.requests}</b></div><div class="card">Input tokens<b>${report.summary.inputTokens}</b></div><div class="card">Output tokens<b>${report.summary.outputTokens}</b></div><div class="card">Cache hit<b>${Math.round(report.summary.cacheHitRate * 100)}%</b></div><div class="card">Avg latency<b>${report.summary.averageDurationMs}ms</b></div></section>
  ${rows || '<p class="muted">No requests captured.</p>'}</body></html>`;
}
