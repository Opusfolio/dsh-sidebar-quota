import test from 'node:test';
import assert from 'node:assert/strict';
let api;
globalThis.window = { __ModuleLoader__: { load: mod => { api = mod.factory(() => ({})).__internals; } } };
await import('../lib/client.js');
delete globalThis.window;
const stamp = new Date(2027, 0, 1, 0, 5).getTime();
const now = stamp - 60_000;
const status = { ok: true, value: { authenticated: true } };
test('Codex seconds and milliseconds display the local calendar date across midnight', () => {
  for (const resetsAt of [stamp / 1000, stamp]) {
    const usage = { ok: true, value: { rateLimits: [{ id: 'codex', windows: [{ windowSeconds: 18000, remainingPercent: 30, resetsAt }] }] } };
    const w = api.parseCodexUsage(status, usage).rows[0].windows[0];
    assert.equal(api.windowResetLabel(w, now), '01/01 00:05 重置');
  }
});
test('AGY windows use their own ISO timestamp; invalid or missing dates are not invented', () => {
  for (const weeklyResetTime of [undefined, 'bad date']) {
    const google = { remainingFraction: 0.3, resetTime: new Date(stamp).toISOString(), weeklyFraction: 1, weeklyResetTime };
    const [short, weekly] = api.parseAgyStatus({ pool: { accounts: [{ quotas: { google } }] } }, now).rows[0].windows;
    assert.equal(api.windowResetLabel(short, now), '01/01 00:05 重置');
    assert.equal(api.windowResetLabel(weekly, now), '重置时间未知');
  }
});
test('relative reset countdown follows local time without inventing a reset', () => {
  for (const [delta, expected] of [[1, '不足1分钟'], [60_000, '还剩 1分钟'], [135 * 60_000, '还剩 2小时15分'], [49 * 3_600_000, '还剩 2天1小时'], [0, '已到重置时间']]) {
    assert.equal(api.formatCountdown(now + delta, now), expected);
  }
  assert.equal(api.formatCountdown(null, now), '重置时间未知');
});
test('elapsed timestamps distinguish a stale quota from a full one', () => {
  assert.equal(api.windowResetLabel({ percent: 28, resetsAt: stamp }, stamp), '01/01 00:05 待刷新');
  assert.equal(api.windowResetLabel({ percent: 100, resetsAt: stamp }, stamp), '01/01 00:05 已到重置时间');
});
