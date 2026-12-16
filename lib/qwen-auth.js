import { readQwen, runQwen } from './qwen.js';

// Device login is owned by the official CLI. No credential, device secret,
// raw diagnostic, or CLI identity is copied to the browser or persisted here.
const allowed = new Set(['account.qianwenai.com', 'platform.qianwenai.com', 'cli.qianwenai.com', 'www.qianwenai.com',
  'qianwenai.com', 't.qianwenai.com', 'www.qianwen.com', 'qianwen.com', 'tongyi.aliyun.com', 'account.aliyun.com']);
export function verificationUrl(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[\s\\]/.test(value)) return null;
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' && allowed.has(u.hostname) && !u.port && !u.username && !u.password) return u.href;
  } catch { /* fail closed */ }
  return null;
}

const events = data => Array.isArray(data?.events) ? data.events : [data];
const authenticated = data => events(data).some(e => e?.authenticated === true && ['success', 'already_authenticated'].includes(e.event));

// Exactly one device flow per Host, even with several sidebar instances or tabs.
export function createQwenSession({ read = readQwen, run = runQwen, now = Date.now } = {}) {
  let state = { phase: 'idle' }, active, previous, lastStatus, attempted = false, disposed = false, generation = 0;
  function finish(job, phase) {
    if (!job || job !== active) return;
    active = undefined;
    clearTimeout(job.timer);
    state = { phase };
    if (phase === 'success') {
      previous = undefined;
      lastStatus = undefined;
      generation++;
    }
    job.abort.abort();
  }
  async function quota(signal) {
    const before = generation;
    let data = await read(signal);
    if (before !== generation && !signal.aborted && !disposed) data = await read(signal);
    if (signal.aborted || disposed) return { status: 'unavailable', windows: [] };
    lastStatus = data.status;
    if (['ready', 'not-subscribed'].includes(data.status)) {
      if (active) finish(active, 'success');
      attempted = false;
      previous = data.status === 'ready' ? { at: now(), windows: data.windows } : undefined;
    } else if (!['expired', 'network', 'timeout', 'unavailable'].includes(data.status)) {
      previous = undefined; // In particular, never keep the previous user's quota after sign-out.
    } else if (previous) {
      data = { ...data, previous };
    }
    return { ...data, canAuto: data.status === 'expired' && !attempted, pending: !!active };
  }
  async function complete(job) {
    try {
      const { data, status } = await run('complete', job.abort.signal);
      const expired = status === 'timeout' || events(data).some(e => ['pending','expired'].includes(e?.event));
      finish(job, authenticated(data) ? 'success' : expired ? 'timeout' : 'failed');
    } catch { finish(job, 'failed'); }
  }
  async function start(auto) {
    if (disposed) return { phase: 'idle' };
    if (active) return state;
    if (auto ? attempted || lastStatus !== 'expired' : !['signed-out', 'expired'].includes(lastStatus)) return { phase: 'idle' };
    attempted = true;
    const job = { abort: new AbortController() };
    active = job;
    state = { phase: 'starting' };
    try {
      const { data, status } = await run('begin', job.abort.signal);
      if (active !== job) return { phase: 'cancelled' };
      if (authenticated(data)) finish(job, 'success');
      else {
        const entry = events(data).find(e => e?.event === 'device_code');
        const url = verificationUrl(entry?.verification_url);
        const seconds = Math.min(300, Number(entry?.expires_in_seconds ?? entry?.expires_in ?? 120));
        if (status === 'network') finish(job, 'network-error');
        else if (status === 'timeout' || seconds <= 0) finish(job, 'timeout');
        else if (!entry?.verification_url || !Number.isFinite(seconds)) finish(job, 'init-failed');
        else if (!url) finish(job, 'blocked-link');
        else {
          state = { phase: 'waiting', url, expiresAt: now() + seconds * 1000 };
          job.timer = setTimeout(() => finish(job, 'timeout'), seconds * 1000);
          job.timer.unref?.();
          void complete(job);
          return { ...state, initiated: true };
        }
      }
    } catch { finish(job, 'failed'); }
    return state;
  }
  return {
    quota, start, check: () => state,
    cancel() { finish(active, 'cancelled'); return state; },
    dispose() { disposed = true; finish(active, 'cancelled'); previous = undefined; },
  };
}
