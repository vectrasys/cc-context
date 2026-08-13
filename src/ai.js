import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildAnalysisTranscript } from "./context.js";

const zone = { type: "string", enum: ["green", "yellow", "red"] };
const strings = { type: "array", items: { type: "string" } };

export const AI_METRICS = {
  4: {
    name: "Signal / Noise",
    description: "How much of the dynamic context still helps with the current task.",
    prompt: `Analyze the signal-to-noise ratio of this coding-agent transcript. Identify the current task from the latest turns. Signal is code, decisions, errors and results still needed for that task. Noise is stale discussion, speculative reads and processed output. Use the authoritative DYNAMIC context total in the header as the denominator, not transcript length. SNR = relevant dynamic tokens / all dynamic tokens. Zone: green >0.7, yellow 0.4-0.7, red <0.4. Be concrete and concise.`,
    schema: {
      type: "object", additionalProperties: false,
      properties: { snr_ratio: { type: "number" }, zone, signal_tokens_estimate: { type: "number" }, noise_tokens_estimate: { type: "number" }, summary: { type: "string" }, recommendations: strings },
      required: ["snr_ratio", "zone", "signal_tokens_estimate", "noise_tokens_estimate", "summary", "recommendations"],
    },
  },
  5: {
    name: "Context Pollution",
    description: "Stale tool output that occupies context without helping anymore.",
    prompt: `Analyze context pollution in this coding-agent transcript. Find tool results and judge each active, stale or partly stale. Results are stale after their decision/error was handled, when an inspected file is no longer used, or after many turns without reference. Use the authoritative totals in the header. Report honestly when tool-result evidence is small. Zone: green <10%, yellow 10-25%, red >25%.`,
    schema: {
      type: "object", additionalProperties: false,
      properties: { pollution_rate: { type: "number" }, zone, stale_tokens: { type: "number" }, total_tool_result_tokens: { type: "number" }, summary: { type: "string" }, worst_offenders: strings, recommendations: strings },
      required: ["pollution_rate", "zone", "stale_tokens", "total_tool_result_tokens", "summary", "worst_offenders", "recommendations"],
    },
  },
  7: {
    name: "Delegation Ratio",
    description: "Whether expensive searches, reads and reviews were isolated in sub-agents.",
    prompt: `Analyze delegation in this coding-agent transcript. Group related tool calls into tasks. Heavy tasks include broad searches, >200-line reads, multi-result web research, long test output and whole-module review. Medium tasks include 50-200-line reads and medium command output. Identify whether Task/sub-agent tools isolated them. Delegation rate is delegated heavy+medium tasks / heavy+medium tasks. If there are none, explain that evidence is insufficient. Zone: green >70%, yellow 30-70%, red <30%.`,
    schema: {
      type: "object", additionalProperties: false,
      properties: { delegation_rate: { type: "number" }, zone, eligible_tasks: { type: "number" }, delegated_tasks: { type: "number" }, tokens_wasted: { type: "number" }, summary: { type: "string" }, recommendations: strings },
      required: ["delegation_rate", "zone", "eligible_tasks", "delegated_tasks", "tokens_wasted", "summary", "recommendations"],
    },
  },
  9: {
    name: "Response Quality",
    description: "Completeness, accuracy and context awareness across the conversation.",
    prompt: `Evaluate assistant response quality in this coding-agent transcript on completeness, accuracy, instruction compliance, context awareness and specificity, each 1-5. The [RESPONSE] blocks are the completed latest turn. Compare early and late quality only if at least four assistant turns exist; otherwise set degradation_coefficient to 0 and state that a trend is not measurable. Flag amnesia, unsupported claims, contradictions and skipped instructions. Zone: green degradation <0.1, yellow 0.1-0.25, red >0.25.`,
    schema: {
      type: "object", additionalProperties: false,
      properties: { degradation_coefficient: { type: "number" }, zone, amnesia_rate: { type: "number" }, early_avg_quality: { type: "number" }, late_avg_quality: { type: "number" }, summary: { type: "string" }, critical_moments: strings, recommendations: strings },
      required: ["degradation_coefficient", "zone", "amnesia_rate", "early_avg_quality", "late_avg_quality", "summary", "critical_moments", "recommendations"],
    },
  },
  11: {
    name: "Instruction Quality",
    description: "Clarity, conflicts, redundancy and actionability of agent instructions.",
    prompt: `Analyze all explicit and implicit instructions: system prompt, tool definitions, project rules and user messages. Atomize compound rules into testable requirements; find conflicts, ambiguity, redundancy and missing coverage. Density is atomic instructions per 1,000 tokens of the FULL authoritative context, never the abridged transcript. Zone uses the worst parameter: green 20-80 instructions, density 5-20, actionable >70%, redundancy <15%, no blocking conflict; yellow 80-150 or density 20-35 or actionable 50-70% or redundancy 15-30%; red outside those bands or >2 blocking conflicts.`,
    schema: {
      type: "object", additionalProperties: false,
      properties: { total_atomic_instructions: { type: "number" }, zone, density: { type: "number" }, actionable_percentage: { type: "number" }, redundancy_percentage: { type: "number" }, conflict_count: { type: "number" }, blocking_conflict_count: { type: "number" }, quality_score: { type: "number" }, summary: { type: "string" }, coverage_gaps: strings, recommendations: strings },
      required: ["total_atomic_instructions", "zone", "density", "actionable_percentage", "redundancy_percentage", "conflict_count", "blocking_conflict_count", "quality_score", "summary", "coverage_gaps", "recommendations"],
    },
  },
};

function diagnostic(error, stdout, stderr, bin, timeoutMs) {
  if (error?.name === "AbortError") return `${bin} analysis cancelled`;
  if (error?.killed && error?.signal === "SIGTERM") return `${bin} analysis timed out after ${Math.round(timeoutMs / 1000)}s`;
  const raw = String(stderr || stdout || error?.message || "unknown error").trim();
  let detail = raw;
  try {
    const envelope = JSON.parse(raw);
    detail = envelope.result || envelope.error?.message || envelope.message || raw;
    if (envelope.api_error_status) detail += ` (HTTP ${envelope.api_error_status})`;
  } catch {
    detail = raw.slice(-1200);
  }
  const code = error?.code && error.code !== "ENOENT" ? ` (exit ${error.code})` : "";
  return `${bin} analyzer failed${code}: ${detail}`;
}

export function runCli(bin, args, stdin, env, { signal, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { env, maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, signal }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      if (error.code === "ENOENT") return reject(new Error(`${bin} CLI was not found in PATH`));
      reject(new Error(diagnostic(error, stdout, stderr, bin, timeoutMs)));
    });
    child.stdin?.end(stdin);
  });
}

export function extractJson(text) {
  const start = String(text).indexOf("{");
  const end = String(text).lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error(`No JSON object in analyzer output: ${String(text).slice(0, 240)}`);
  return JSON.parse(String(text).slice(start, end + 1));
}

function analyzerEnvironment(upstream) {
  const env = { ...process.env, CC_CONTEXT_ANALYSIS: "1" };
  delete env.CC_CONTEXT_ACTIVE;
  delete env.CC_CONTEXT_ADMIN_URL;
  delete env.CC_CONTEXT_SESSION_ID;
  if (upstream) env.ANTHROPIC_BASE_URL = upstream;
  return env;
}

async function withClaude(metric, transcript, options) {
  const prompt = `${metric.prompt}\n\nReturn only a JSON object matching this schema:\n${JSON.stringify(metric.schema)}\n\n<transcript>\n${transcript}\n</transcript>`;
  const raw = await runCli(options.claudeBin || "claude", [
    "-p", "--model", options.claudeModel || "claude-fable-5", "--output-format", "json",
    "--system-prompt", "You are a context analysis engine. Reply with one JSON object and no markdown.",
  ], prompt, analyzerEnvironment(options.upstream), options);
  const envelope = JSON.parse(raw);
  if (envelope.is_error) throw new Error(String(envelope.result || "Claude analyzer failed"));
  return extractJson(envelope.result || "");
}

async function withCodex(metric, transcript, options) {
  const directory = await mkdtemp(path.join(tmpdir(), "cc-context-schema-"));
  const schemaPath = path.join(directory, "schema.json");
  try {
    await writeFile(schemaPath, JSON.stringify(metric.schema));
    const raw = await runCli(options.codexBin || "codex", [
      "exec", "--json", "--skip-git-repo-check", "-s", "read-only", "-c", "mcp_servers={}", "--output-schema", schemaPath, "-",
    ], `${metric.prompt}\n\n<transcript>\n${transcript}\n</transcript>`, analyzerEnvironment(options.upstream), options);
    let message;
    for (const line of raw.split("\n")) {
      try {
        const event = JSON.parse(line);
        if (event.item?.type === "agent_message") message = event.item.text;
      } catch {
        // The JSONL stream can contain non-event progress lines.
      }
    }
    if (!message) throw new Error(`No agent message in Codex output: ${raw.slice(0, 240)}`);
    return extractJson(message);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function analyzeMetric(metricId, transcript, harness = "codex", options = {}) {
  const metric = AI_METRICS[metricId];
  if (!metric) throw new Error(`Unknown AI metric: ${metricId}`);
  if (!transcript) throw new Error("This request has no captured JSON body to analyze");
  return harness === "claude" ? withClaude(metric, transcript, options) : withCodex(metric, transcript, options);
}

export function normalizeMetric(metricId, raw, record) {
  const assistantTurns = (record.request?.body?.messages || []).filter((message) => message.role === "assistant").length + 1;
  const definitions = {
    4: [Number(raw.snr_ratio) * 100, `${(Number(raw.snr_ratio) * 100).toFixed(0)}% signal`],
    5: [Number(raw.pollution_rate), `${Number(raw.pollution_rate).toFixed(1)}% stale`],
    7: [Number(raw.delegation_rate), raw.eligible_tasks ? `${Number(raw.delegation_rate).toFixed(0)}% delegated` : "n/a"],
    9: [Number(raw.late_avg_quality), assistantTurns >= 4 ? `${Number(raw.late_avg_quality).toFixed(1)} / 5` : `${Number(raw.late_avg_quality).toFixed(1)} / 5 · no trend`],
    11: [Number(raw.quality_score), `${Number(raw.quality_score).toFixed(1)} / 5`],
  };
  const [value, displayValue] = definitions[metricId] || [0, "—"];
  const insufficient = (metricId === 5 && Number(raw.total_tool_result_tokens) < 2000)
    || (metricId === 7 && !Number(raw.eligible_tasks))
    || (metricId === 9 && assistantTurns < 4);
  return {
    metricId,
    name: AI_METRICS[metricId].name,
    description: AI_METRICS[metricId].description,
    value,
    displayValue,
    zone: insufficient ? "neutral" : raw.zone,
    insufficient,
    summary: String(raw.summary || ""),
    recommendations: raw.recommendations || raw.worst_offenders || raw.critical_moments || [],
    raw,
    completedAt: new Date().toISOString(),
  };
}

export async function analyzeRecord(record, {
  harness = "codex",
  onProgress = () => {},
  runner = analyzeMetric,
  metricIds = Object.keys(AI_METRICS).map(Number),
  concurrency = 2,
  signal,
  ...options
} = {}) {
  if (!["codex", "claude"].includes(harness)) throw new Error(`Unsupported harness: ${harness}`);
  const transcript = buildAnalysisTranscript(record);
  const ids = metricIds.map(Number);
  for (const metricId of ids) if (!AI_METRICS[metricId]) throw new Error(`Unknown AI metric: ${metricId}`);
  const metrics = {};
  const active = new Set();
  let next = 0;
  let completed = 0;
  const progress = () => onProgress({ completed, total: ids.length, active: [...active], metrics: { ...metrics } });
  const worker = async () => {
    while (next < ids.length) {
      if (signal?.aborted) throw signal.reason || new Error("Analysis cancelled");
      const metricId = ids[next];
      next += 1;
      active.add(metricId);
      await progress();
      try {
        const raw = await runner(metricId, transcript, harness, { ...options, signal });
        metrics[metricId] = normalizeMetric(metricId, raw, record);
      } catch (error) {
        if (signal?.aborted) throw signal.reason || new Error("Analysis cancelled");
        metrics[metricId] = { metricId, name: AI_METRICS[metricId].name, zone: "neutral", error: error.message };
      } finally {
        active.delete(metricId);
      }
      completed += 1;
      await progress();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(Number(concurrency) || 1, ids.length)) }, worker));
  return metrics;
}
