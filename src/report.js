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

export function reportJson(report) {
  return JSON.stringify(report, null, 2);
}

export function reportCsv(report) {
  const header = ["started_at", "method", "path", "model", "status", "duration_ms", "input_tokens", "output_tokens", "cache_read_tokens", "tool_calls", "error"];
  const rows = report.requests.map((record) => {
    const usage = record.response?.analysis?.usage || {};
    const request = record.analysis?.request || {};
    return [
      record.startedAt,
      record.method,
      record.path,
      record.model,
      record.status,
      record.durationMs,
      usage.input_tokens || request.estimatedInputTokens,
      usage.output_tokens,
      usage.cache_read_input_tokens,
      request.toolCalls,
      record.error,
    ].map(csvCell).join(",");
  });
  return [header.map(csvCell).join(","), ...rows].join("\n");
}

export function reportMarkdown(report) {
  const summary = report.summary;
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
    "| Time | Model | Status | Input | Output | Tools | Latency |",
    "|---|---|---:|---:|---:|---:|---:|",
  ];
  for (const record of report.requests) {
    const usage = record.response?.analysis?.usage || {};
    const request = record.analysis?.request || {};
    lines.push(`| ${record.startedAt} | ${record.model || "—"} | ${record.status || "—"} | ${usage.input_tokens || request.estimatedInputTokens || 0} | ${usage.output_tokens || 0} | ${request.toolCalls || 0} | ${record.durationMs || 0} ms |`);
  }
  return `${lines.join("\n")}\n`;
}

export function reportHtml(report) {
  const rows = report.requests.map((record) => {
    const usage = record.response?.analysis?.usage || {};
    const request = record.analysis?.request || {};
    const signals = record.analysis?.signals?.signals || [];
    return `<article class="request">
      <div class="request-head"><strong>${escapeHtml(record.model || record.path)}</strong><span class="status">${escapeHtml(record.status || record.state)}</span></div>
      <div class="metrics"><span>Input <b>${usage.input_tokens || request.estimatedInputTokens || 0}</b></span><span>Output <b>${usage.output_tokens || 0}</b></span><span>Tools <b>${request.toolCalls || 0}</b></span><span>Latency <b>${record.durationMs || 0}ms</b></span></div>
      <div class="signals">${signals.map((signal) => `<span class="${escapeHtml(signal.status)}">${escapeHtml(signal.label)} · ${escapeHtml(signal.detail)}</span>`).join("")}</div>
      <details><summary>Captured request</summary><pre>${escapeHtml(JSON.stringify(record.request?.body, null, 2))}</pre></details>
    </article>`;
  }).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>cc-context report</title><style>
  :root{color-scheme:dark;font-family:Inter,ui-sans-serif,system-ui;background:#090b10;color:#edf0f7}body{max-width:1100px;margin:auto;padding:48px 24px;background:radial-gradient(circle at 20% 0,#15263c 0,transparent 35%)}h1{font-size:42px;letter-spacing:-.05em;margin-bottom:4px}.muted{color:#9099aa}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:32px 0}.card,.request{background:#11151d;border:1px solid #252c39;border-radius:16px;padding:18px}.card b{display:block;font-size:28px;margin-top:8px}.request{margin:12px 0}.request-head{display:flex;justify-content:space-between}.status{color:#8bd5ca}.metrics,.signals{display:flex;gap:10px;flex-wrap:wrap;margin-top:15px}.metrics span,.signals span{background:#181e29;border-radius:999px;padding:7px 11px;font-size:13px}.signals .good{color:#8bd5ca}.signals .warn{color:#eed49f}.signals .risk{color:#ed8796}summary{cursor:pointer;margin-top:16px;color:#9db7e7}pre{overflow:auto;white-space:pre-wrap;font-size:12px;color:#bdc6d8;border-left:2px solid #3a86ff;padding-left:14px}</style></head><body>
  <p class="muted">LOCAL CLAUDE CODE OBSERVABILITY</p><h1>cc/context</h1><p class="muted">Generated ${escapeHtml(report.generatedAt)} · ${escapeHtml(report.session.upstream || "")}</p>
  <section class="cards"><div class="card">Requests<b>${report.summary.requests}</b></div><div class="card">Input tokens<b>${report.summary.inputTokens}</b></div><div class="card">Output tokens<b>${report.summary.outputTokens}</b></div><div class="card">Cache hit<b>${Math.round(report.summary.cacheHitRate * 100)}%</b></div><div class="card">Avg latency<b>${report.summary.averageDurationMs}ms</b></div></section>
  ${rows || '<p class="muted">No requests captured.</p>'}</body></html>`;
}
