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

// Use the DSH host's calendar, not UTC or the remote browser's time zone.
function calendarDay(time) {
  if (!Number.isFinite(time)) return null;
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return null;
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function bucket() { return { ...counts(), providers: new Map() }; }
function collect(target, row) {
  const { provider, model } = row;
  if (!target.providers.has(provider)) target.providers.set(provider, { provider, ...counts(), models: new Map() });
  const group = target.providers.get(provider);
  if (!group.models.has(model)) group.models.set(model, { model, ...counts() });
  add(group.models.get(model), row);
  add(group, row);
  add(target, row);
}
function finish({ providers, ...totals }) {
  return { ...totals, groups: [...providers.values()].sort(byVolume).map(group => ({
    ...group, models: [...group.models.values()].sort(byVolume)
  })) };
}

export function summarize(events) {
  const rows = new Map();
  let route, pending, first = null, last = null, missing = 0;
  function settle() {
    if (!pending) return;
    const { usage, provider, model, time } = pending;
    pending = undefined;
    const day = calendarDay(time);
    const key = JSON.stringify([day, provider, model]);
    if (!rows.has(key)) rows.set(key, { day, provider, model, missing: 0, ...counts() });
    if (!usage) { missing++; rows.get(key).missing++; return; }
    add(rows.get(key), usage);
    if (day) {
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
    const days = new Map();
    const report = { status: "ready", ...bucket(), first: null, last: null, skipped: 0, missing: 0, undated: 0 };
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
        if (row.calls) collect(report, row);
        if (!row.day) { report.undated += row.calls + row.missing; continue; }
        if (!days.has(row.day)) days.set(row.day, { date: row.day, missing: 0, ...bucket() });
        const day = days.get(row.day);
        day.missing += row.missing;
        if (row.calls) collect(day, row);
      }
    }
    if (sessions.length && report.skipped === sessions.length) return { status: "unavailable" };
    const daily = [...days.values()].map(finish).sort((a, b) => a.date.localeCompare(b.date));
    return { ...finish(report), daily, today: calendarDay(Date.now()), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  };
}
