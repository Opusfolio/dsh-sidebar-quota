// Aggregate only durable, provider-reported usage. Never cache messages or stream chunks.
const fields = ["input", "output", "read", "write", "total", "calls"];
const counts = () => ({ input: 0, output: 0, read: 0, write: 0, total: 0, calls: 0 });
const add = (target, row) => { for (const key of fields) target[key] += row[key]; };
const label = value => typeof value === "string" && value.trim() ? value.trim().slice(0, 160) : "";
const byVolume = (a, b) => b.total - a.total;

function sample(data) {
  const usage = data.usage ?? data.stream?.findLast(item => item.chunk?.type === "usage")?.chunk.usage;
  if (!usage) return null;
  const { inputTokens: input, outputTokens: output, cacheReadTokens: read = 0, cacheWriteTokens: write = 0 } = usage;
  if (![input, output, read, write].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  return { input, output, read, write, total: input + output + read + write, calls: 1 };
}

export function summarize(events) {
  const rows = new Map();
  let route, pending, first = null, last = null, missing = 0;
  function settle() {
    if (!pending) return;
    const { usage, provider, model, time } = pending;
    pending = undefined;
    if (!usage) { missing++; return; }
    const key = JSON.stringify([provider, model]);
    if (!rows.has(key)) rows.set(key, { provider, model, ...counts() });
    add(rows.get(key), usage);
    if (Number.isFinite(time)) {
      first = Math.min(first ?? time, time);
      last = Math.max(last ?? time, time);
    }
  }
  for (const { type, time, data } of events) {
    if (type === "request/context") { route = data; continue; }
    if (type === "llm/retry-started") { settle(); continue; }
    if (type !== "assistant/message" && type !== "assistant/attempt") continue;
    const { turn, step } = data;
    if (pending && (pending.turn !== turn || pending.step !== step)) settle();
    // DSH replaces the last sample for the same attempt, not the entire step on retry.
    const usage = sample(data);
    if (!usage && pending) continue;
    const source = data.message?.source;
    pending = { turn, step, time, usage, provider: label(source?.provider) || label(route?.provider),
      model: label(source?.model) || label(route?.model) };
  }
  settle();
  return { rows: [...rows.values()], first, last, missing };
}

export function createUsageReport(storage) {
  const cache = new Map();
  async function readSession(id, signal) {
    const handle = await storage.open(id, "read", { signal });
    try {
      // The backend provides the exact inherited prefix (also for nested forks).
      const { events } = await handle.read(handle.inheritedEventCount, undefined, { signal });
      return summarize(events);
    } finally { await handle.close(); }
  }
  return async signal => {
    const sessions = await storage.list({ signal });
    const ids = new Set(sessions.map(item => item.header.id));
    for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
    const providers = new Map();
    const report = { status: "ready", ...counts(), first: null, last: null, skipped: 0, missing: 0 };
    // Serial reads bound peak memory. Unchanged sessions require only metadata on refresh.
    for (const { header: { id }, revision } of sessions) {
      signal.throwIfAborted();
      let entry = cache.get(id);
      if (!entry || entry.revision !== revision) {
        try {
          entry = { revision, summary: await readSession(id, signal) };
          cache.set(id, entry);
        } catch {
          signal.throwIfAborted();
          report.skipped++;
          continue;
        }
      }
      const { rows, first, last, missing } = entry.summary;
      report.missing += missing;
      if (first !== null) report.first = Math.min(report.first ?? first, first);
      if (last !== null) report.last = Math.max(report.last ?? last, last);
      for (const row of rows) {
        const { provider, model } = row;
        if (!providers.has(provider)) providers.set(provider, { provider, ...counts(), models: new Map() });
        const group = providers.get(provider);
        if (!group.models.has(model)) group.models.set(model, { model, ...counts() });
        add(group.models.get(model), row);
        add(group, row);
        add(report, row);
      }
    }
    if (sessions.length && report.skipped === sessions.length) return { status: "unavailable" };
    const groups = [...providers.values()].sort(byVolume).map(group => ({
      ...group, models: [...group.models.values()].sort(byVolume)
    }));
    return { ...report, groups };
  };
}
