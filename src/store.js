import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";

export class TrafficStore extends EventEmitter {
  constructor({ maxRequests = 250, sessionId = randomUUID(), startedAt = new Date().toISOString() } = {}) {
    super();
    this.maxRequests = maxRequests;
    this.sessionId = sessionId;
    this.startedAt = startedAt;
    this.records = [];
  }

  add(record) {
    const created = { id: randomUUID(), ...record };
    this.records.push(created);
    if (this.records.length > this.maxRequests) this.records.shift();
    this.emit("change", { type: "upsert", record: created });
    return created;
  }

  update(id, patch) {
    const record = this.records.find((item) => item.id === id);
    if (!record) return undefined;
    Object.assign(record, patch);
    this.emit("change", { type: "upsert", record });
    return record;
  }

  get(id) {
    return this.records.find((item) => item.id === id);
  }

  list() {
    return [...this.records].reverse();
  }

  clear() {
    this.records.length = 0;
    this.emit("change", { type: "clear" });
  }

  summary() {
    const completed = this.records.filter((record) => record.completedAt);
    const totals = completed.reduce(
      (result, record) => {
        const usage = record.response?.analysis?.usage || {};
        const request = record.analysis?.request || {};
        result.inputTokens += request.actualInputTokens
          || ((usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0))
          || request.estimatedInputTokens || 0;
        result.outputTokens += usage.output_tokens || 0;
        result.cacheReadTokens += usage.cache_read_input_tokens || 0;
        result.cacheCreationTokens += usage.cache_creation_input_tokens || 0;
        result.toolCalls += request.toolCalls || 0;
        result.durationMs += record.durationMs || 0;
        if ((record.status || 0) >= 400 || record.error) result.errors += 1;
        return result;
      },
      {
        requests: this.records.length,
        completed: completed.length,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        toolCalls: 0,
        durationMs: 0,
        errors: 0,
      },
    );
    totals.averageDurationMs = totals.completed ? Math.round(totals.durationMs / totals.completed) : 0;
    totals.cacheHitRate = totals.inputTokens ? totals.cacheReadTokens / totals.inputTokens : 0;
    return totals;
  }

  report(meta = {}) {
    return {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      session: { id: this.sessionId, startedAt: this.startedAt, ...meta },
      summary: this.summary(),
      requests: [...this.records],
    };
  }
}
