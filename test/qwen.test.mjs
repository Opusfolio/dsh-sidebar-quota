import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createQwenReader, findQwenCli, parseQwenPlan, QWEN_METHOD, readQwen } from "../lib/qwen.js";

const personal = individual => ({ individual });
const resetAt = "2026-12-30T00:00:00+08:00";
const active = personal({ status: "active", tiers: [{ tier: "standard", windowType: "monthly", remainingPct: 37.25, resetAt }], identity: "private" });

test("uses the CLI's real personal monthly/legacy weekly windows, with no guessed dates or totals", () => {
  assert.deepEqual(parseQwenPlan(active), { status: "ready", windows: [
    { period: "monthly", percent: 37.25, resetsAt: Date.parse(resetAt) },
  ] });
  assert.deepEqual(parseQwenPlan(personal({ status: "active", tiers: [
    { windowType: "monthly", usedPct: 100, resetAt: "2026-12-30" },
    { windowType: "weekly", usedPct: 0, resetAt: "2026-12-30T00:00:00" },
    { windowType: "daily", remainingPct: 60 },
  ] })), { status: "ready", windows: [
    { period: "weekly", percent: 100, resetsAt: null },
    { period: "monthly", percent: 0, resetsAt: null },
  ] });
  assert.deepEqual(parseQwenPlan(personal({ status: "active", monthlyCredits: { usedPct: 22, resetTime: resetAt } })),
    { status: "ready", windows: [{ period: "monthly", percent: 78, resetsAt: Date.parse(resetAt) }] });
});

test("distinguishes signed-in non-subscription from invalid, unknown and other-edition data", () => {
  assert.equal(parseQwenPlan(personal({ status: "not_subscribed" })).status, "not-subscribed");
  for (const data of [null, { team: active.individual }, personal({ status: "unknown" }),
    personal({ status: "active", tiers: [{ windowType: "monthly", remainingPct: null, usedPct: 120 }] }),
    personal({ status: "active", tiers: [{ windowType: "monthly", remainingPct: 42 }, { windowType: "monthly", remainingPct: 5 }] }),
  ]) assert.deepEqual(parseQwenPlan(data), { status: "unavailable", windows: [] });
});

test("only invokes the fixed official read command, filters the environment and sanitizes results", async () => {
  const entry = join(tmpdir(), "test-qwen", "dist", "bin", "qianwen.js");
  const signal = new AbortController().signal;
  let calls = 0;
  const options = {
    find: async () => ({ entry }), electron: true, execPath: "fake-electron",
    env: { USERPROFILE: "hello", GITHUB_TOKEN: "test-secret", NODE_OPTIONS: "--require fake.js" },
    run: async (executable, args, opt) => {
      calls++;
      assert.equal(executable, "fake-electron");
      assert.deepEqual(args, [entry, "subscription", "tokenplan", "status", "--edition", "individual", "--format", "json"]);
      assert.equal(opt.timeout, 22_000);
      assert.equal(opt.signal, signal);
      assert.equal(opt.windowsHide, true);
      assert.equal(opt.shell, undefined);
      assert.deepEqual(opt.env, { USERPROFILE: "hello", ELECTRON_RUN_AS_NODE: "1" });
      return { stdout: JSON.stringify(active), stderr: "ignored-private" };
    },
  };
  // Assertions inside adapter errors would produce unavailable, so check success and the call count too.
  assert.deepEqual(await readQwen(signal, options), parseQwenPlan(active));
  assert.equal(calls, 1);
  const throws = (code, killed) => async () => { throw Object.assign(Error("do not expose this"), { code, killed }); };
  assert.deepEqual(await readQwen(signal, { ...options, run: throws(2) }), { status: "signed-out", windows: [] });
  assert.deepEqual(await readQwen(signal, { ...options, run: throws(null, true) }), { status: "timeout", windows: [] });
  assert.deepEqual(await readQwen(signal, { ...options, run: throws(3) }), { status: "network", windows: [] });
  const expired = async () => { throw { code: 2, stderr: JSON.stringify({ error: { code: 'TOKEN_EXPIRED', message: 'private' } }) }; };
  assert.deepEqual(await readQwen(signal, { ...options, run: expired }), { status: 'expired', windows: [] });
  assert.equal((await readQwen(signal, { ...options, find: async () => ({ status: "missing-cli" }), run: throws(3) })).status, "missing-cli");
});

test("Windows and Unix can use an explicit official package entry; arbitrary JS is rejected", async t => {
  const root = await mkdtemp(join(tmpdir(), "dsh-qwen-entry-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entry = join(root, "dist", "bin", "qianwen.js");
  await mkdir(dirname(entry), { recursive: true });
  await writeFile(entry, "// test fixture, never executes");
  const manifest = { name: "@qianwenai/qianwen-cli", version: "1.14.0", bin: { qianwen: "dist/bin/qianwen.js" } };
  const file = join(root, "package.json");
  await writeFile(file, JSON.stringify(manifest));
  assert.equal((await findQwenCli({ DSH_QIANWEN_CLI_PATH: entry })).entry, await realpath(entry));
  manifest.version = "1.13.0";
  await writeFile(file, JSON.stringify(manifest));
  assert.equal((await findQwenCli({ DSH_QIANWEN_CLI_PATH: entry })).status, "unsupported-cli");
  manifest.name = "unrelated";
  await writeFile(file, JSON.stringify(manifest));
  assert.equal((await findQwenCli({ DSH_QIANWEN_CLI_PATH: entry })).status, "missing-cli");
});

test("the owner-only /api route checks the RPC envelope, coalesces polls, and aborts on unload", async () => {
  let calls = 0;
  let cliSignal;
  let resolve;
  const reader = createQwenReader(signal => {
    calls++;
    cliSignal = signal;
    return new Promise(done => { resolve = done; });
  });
  const path = `/api/${QWEN_METHOD}`;
  assert.equal(reader.route.path, path);
  const rpcId = "01234567-89ab-cdef-0123-456789abcdef";
  const input = (payload = {}, method = QWEN_METHOD) => new Request(`http://dsh.local${path}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "client-request", rpcId, method, payload }),
  });
  const fetch = reader.route.fetch;
  assert.equal((await fetch(input({ path: "nope" }))).status, 400);
  assert.equal((await fetch(input({}, "wrong-method"))).status, 400);
  assert.equal(calls, 0);
  const a = fetch(input());
  const b = fetch(input());
  await new Promise(done => setImmediate(done));
  assert.equal(calls, 1);
  resolve(parseQwenPlan(active));
  for (const response of await Promise.all([a, b])) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), { type: "server-response", rpcId, result: { ok: true, value: parseQwenPlan(active) } });
  }
  const c = fetch(input());
  await new Promise(done => setImmediate(done));
  reader.dispose();
  assert.equal(cliSignal.aborted, true);
  resolve(parseQwenPlan(active));
  assert.equal((await c).status, 503);
});
