import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const bundle = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
const NOW = Date.parse("2026-12-08T04:00:00Z");
const HOUR = 3600;
const WEEK = 7 * 86400;
const ok = value => ({ ok: true, value });
const signedIn = ok({ authenticated: true });
const usage = ok({ rateLimits: [{ id: "codex", windows: [
  { remainingPercent: 19, windowSeconds: WEEK, resetsAt: NOW + 51 * HOUR * 1000 },
  { remainingPercent: 87, windowSeconds: 5 * HOUR, resetsAt: NOW / 1000 + 8100 }
] }] });
const quotas = {
  google: { remainingFraction: 0.3345, weeklyFraction: 0.176, resetTime: "2026-12-08T03:00:00Z" },
  anthropic: { weeklyFraction: 0.7644, weeklyResetTime: "2026-12-14T07:21:51Z" }
};
const account = (id, values = quotas, enabled = true) => ({ id, enabled, quotas: values });
const status = { pool: { accounts: [account("primary")] } };
const json = value => JSON.parse(JSON.stringify(value)); // Strip VM-realm prototypes for deep comparisons.
const settled = () => new Promise(resolve => setImmediate(resolve));

function events() {
  const listeners = new Map();
  return {
    addEventListener(key, fn) {
      if (!listeners.has(key)) listeners.set(key, new Set());
      listeners.get(key).add(fn);
    },
    removeEventListener(key, fn) { listeners.get(key)?.delete(fn); },
    emit(key) { for (const fn of listeners.get(key) ?? []) fn(); },
    count() { return [...listeners.values()].reduce((n, set) => n + set.size, 0); }
  };
}

function response(body = status, code = 200, etag = '"one"') {
  return {
    status: code, ok: code >= 200 && code < 300,
    headers: new Headers(etag ? { etag } : {}),
    json: async () => body, text: async () => JSON.stringify(body)
  };
}

function fixture() {
  let now = NOW;
  let serial = 0;
  const timers = new Map();
  const styles = new Set();
  const effects = [];
  const calls = [];
  const qwenCalls = [];
  const usageCalls = [];
  const urls = [];
  const imports = [];
  const slots = [];
  const connectionEvents = events();
  const window = events();
  const document = {
    ...events(), visibilityState: "visible",
    head: { appendChild(el) { styles.add(el); } },
    createElement(tag) {
      assert.equal(tag, "style");
      return { dataset: {}, remove() { styles.delete(this); } };
    }
  };
  const handlers = {
    rpc: async (_route, method) => method.endsWith("/status") ? signedIn : usage,
    qwen: async () => ({ ok: false, error: { code: "forbidden" } }),
    tokens: async () => ok({ status: "ready", calls: 0, groups: [] }),
    fetch: async () => response()
  };
  const rpc = { call(...args) {
    if (args[1].startsWith("dsh-sidebar-quota/qwen-")) { qwenCalls.push(args); return handlers.qwen(...args); }
    if (args[1] === "dsh-sidebar-quota/token-usage") { usageCalls.push(args); return handlers.tokens(...args); }
    calls.push(json(args));
    return handlers.rpc(...args);
  } };
  const ctx = {
    get(key) { if (key === "locale") return undefined; assert.equal(key, "connection"); return { rpc }; },
    inject(keys, install) {
      assert.deepEqual(Array.from(keys), ["accountUi", "remote", "remote.account", "locale"]);
      assert.equal(typeof install, "function");
      // This host has no account service: Cordis does not activate the optional scope.
    },
    on(key, fn) {
      connectionEvents.addEventListener(key, fn);
      return () => connectionEvents.removeEventListener(key, fn);
    },
    effect(fn) { effects.push(fn()); },
    slots: {
      inject(slot, install) {
        assert.ok(["sidebar.footer.action", "settings.section", "settings.section.icon"].includes(slot));
        return install();
      },
      register(spec, render) {
        const entry = { spec, render };
        slots.push(entry);
        return () => slots.splice(slots.indexOf(entry), 1);
      }
    }
  };

  // Minimal synchronous hook host. Subscriptions persist across rerenders and
  // wide/rail changes. Each mounted slot gets independent local component state.
  let rendering;
  const React = {
    createElement(tag, props, ...children) { return { tag, props: props ?? {}, children: children.flat(Infinity) }; },
    useSyncExternalStore(subscribe, read) {
      const instance = rendering;
      instance.unsubscribe ??= subscribe(() => { instance.dirty = true; });
      return read();
    },
    useState(initial) {
      const instance = rendering;
      const slot = instance.stateIndex++;
      instance.state[slot] ??= initial;
      return [instance.state[slot], update => {
        instance.state[slot] = typeof update === "function" ? update(instance.state[slot]) : update;
        instance.dirty = true;
      }];
    },
    useId() { return rendering.id ??= `test-id-${++serial}`; },
    useReducer(reducer, initial) {
      const instance = rendering;
      instance.value ??= initial;
      return [instance.value, action => { instance.value = reducer(instance.value, action); instance.dirty = true; }];
    },
    useEffect(setup, deps) {
      const instance = rendering;
      assert.deepEqual(Array.from(deps), []); // The widget clock is a mount-only effect.
      if (!instance.cleanup) instance.pending = setup;
    }
  };
  let plugin;
  let moduleId;
  window.__ModuleLoader__ = { load({ id, factory }) {
    moduleId = id;
    plugin = factory(key => { imports.push(key); assert.equal(key, "react"); return React; });
  } };
  function timer(fn, ms, repeat = false) {
    const id = ++serial;
    timers.set(id, { fn, ms, repeat, due: now + ms });
    return id;
  }
  runInNewContext(bundle, {
    window, document, location: { origin: "http://dsh.local" }, AbortController,
    Date: class extends Date { static now() { return now; } },
    fetch(url, init) { urls.push({ url, init }); return handlers.fetch(url, init); },
    setTimeout: timer, setInterval: (fn, ms) => timer(fn, ms, true),
    clearTimeout: id => timers.delete(id), clearInterval: id => timers.delete(id)
  });
  return {
    plugin, moduleId, imports, ctx, handlers, calls, qwenCalls, usageCalls, urls, styles, slots, timers, window, document, connectionEvents,
    mount(slot = "sidebar.footer.action") {
      const { render } = slots.find(entry => entry.spec.name === slot);
      const instance = { dirty: true, state: [] };
      let tree, lastWide;
      return {
        draw(wide) {
          if (!instance.dirty && lastWide === wide) return tree;
          lastWide = wide;
          instance.dirty = false;
          instance.stateIndex = 0;
          rendering = instance;
          try { tree = render({ wide }); } finally { rendering = undefined; }
          if (instance.pending) {
            instance.cleanup = instance.pending() ?? (() => {});
            instance.pending = undefined;
          }
          return tree;
        },
        unmount() { instance.cleanup?.(); instance.unsubscribe?.(); }
      };
    },
    dispose() { for (const off of effects.splice(0).reverse()) off(); },
    visible(value) { document.visibilityState = value ? "visible" : "hidden"; document.emit("visibilitychange"); },
    async advance(ms) {
      const until = now + ms;
      for (;;) {
        const next = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
        if (!next || next[1].due > until) break;
        const [id, scheduled] = next;
        now = scheduled.due;
        if (scheduled.repeat) scheduled.due += scheduled.ms;
        else timers.delete(id);
        scheduled.fn();
        await settled();
      }
      now = until;
    }
  };
}

const helpers = fixture().plugin.__internals;
const { parseCodexUsage, parseAgyStatus, formatCountdown, formatWindowLabel, pickBarTone } = helpers;
const labels = data => Array.from(data.rows, row => row.label);

test("client registers its DSH envelope, host export, bundle patch and only host React", async () => {
  const f = fixture();
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
  const host = await import("../lib/index.js");
  assert.equal(host.name, "sidebar-quota");
  let deps;
  let channel;
  host.apply({ inject(keys, install) {
    deps = keys;
    install({ effect(fn) { assert.equal(typeof fn(), "function"); }, connection: { fetch: {
      register(route) { channel = route.path; assert.equal(typeof route.fetch, "function"); assert.deepEqual(route.methods, ["POST"]); }
    } } });
  } });
  assert.deepEqual(deps, ["connection"]);
  assert.equal(channel, "/api/dsh-sidebar-quota/qwen-token-plan");
  assert.equal(manifest.name, f.moduleId);
  assert.equal(manifest.exports["./client"], "./lib/client.js");
  assert.equal(manifest.dsh.bundle.patch, "./cordis.patch.yml");
  assert.match(readFileSync(new URL("../cordis.patch.yml", import.meta.url), "utf8"), /id: sidebar-quota\s+name: "dsh-sidebar-quota"/);
  assert.deepEqual(f.imports, ["react"]);
  assert.equal(f.plugin.name, "sidebar-quota");
  assert.deepEqual(json(f.plugin.inject), ["slots", "connection"]);
  assert.equal(typeof f.plugin.apply, "function");
});

test("Codex prefers the case-insensitive ID and sorts and normalizes both reset timestamp units", () => {
  const other = { id: "other", windows: [{ remainingPercent: 100, windowSeconds: 60 }] };
  const result = parseCodexUsage(signedIn, ok({ rateLimits: [
    other, { ...usage.value.rateLimits[0], id: "CoDeX" }
  ] }));
  assert.deepEqual(json(result.rows), [{ label: "Codex", windows: [
    { seconds: 18000, percent: 87, resetsAt: NOW + 8100000 },
    { seconds: WEEK, percent: 19, resetsAt: NOW + 51 * HOUR * 1000 }
  ] }]);
});

test("Codex falls back to the first displayable limit and rejects malformed windows", () => {
  const invalid = [null, -1, 101, "42", NaN].map(p => ({ remainingPercent: p, windowSeconds: 60 }));
  const other = { windows: [
    ...invalid, ...[0, Infinity, -1, "60"].map(s => ({ remainingPercent: 50, windowSeconds: s })),
    { remainingPercent: 0, windowSeconds: 60 }, { remainingPercent: 100, windowSeconds: 120 }
  ] };
  for (const limits of [[null, {}, other], [{ id: "codex", windows: invalid }, other]]) {
    assert.deepEqual(json(parseCodexUsage(signedIn, ok({ rateLimits: limits })).rows[0].windows), [
      { seconds: 60, percent: 0, resetsAt: null }, { seconds: 120, percent: 100, resetsAt: null }
    ]);
  }
});

test("Codex reports sign-in, RPC envelope errors and empty data", () => {
  const error = { ok: false, error: { code: "unavailable", message: "离线" } };
  assert.equal(parseCodexUsage(ok({ authenticated: false }), usage).message, "未登录");
  assert.equal(parseCodexUsage(error, usage).message, "离线");
  assert.equal(parseCodexUsage(signedIn, error).message, "离线");
  for (const [accountStatus, quota] of [[null, usage], [ok({}), usage], [signedIn, null], [signedIn, ok({})]]) {
    assert.equal(parseCodexUsage(accountStatus, quota).rows.length, 0);
  }
});

test("AGY maps families and keeps only finite windows, clamps fractions and marks elapsed resets", () => {
  const agy = parseAgyStatus({ pool: { accounts: [account("a", {
    ...quotas, argon: { remainingFraction: -1, weeklyFraction: 3, weeklyResetTime: "2025-01-01Z" }
  })] } }, NOW);
  assert.deepEqual(labels(agy), ["Gemini", "Claude", "Argon"]);
  assert.deepEqual(json(agy.rows.map(row => row.windows.map(w => w.percent))), [[33, 18], [76], [0, 100]]);
  assert.equal(agy.rows[0].windows[0].resetting, true);
  assert.equal(agy.rows[1].windows[0].seconds, WEEK);
  assert.equal(agy.rows[1].windows[0].resetting, false);
  assert.equal(agy.rows[2].windows[1].resetting, false);
  const valid = { google: { remainingFraction: "0.9" }, anthropic: { remainingFraction: 0, resetTime: "bad" }, argon: { weeklyFraction: NaN } };
  const result = parseAgyStatus({ pool: { accounts: [account("b", valid)] } }, NOW);
  assert.deepEqual(labels(result), ["Claude"]);
  assert.equal(result.rows[0].windows[0].resetsAt, null);
});

test("AGY selects last active, primary, first enabled and first account in that order", () => {
  const accounts = ["a", "b", "c", "d"].map((id, i) => account(id, { google: { weeklyFraction: i / 10 } }, i > 0));
  const selected = pool => parseAgyStatus({ pool: { accounts, ...pool } }).rows[0].windows[0].percent;
  assert.equal(selected({ primaryAccountId: "c", lastActiveAccountId: "d" }), 30);
  assert.equal(selected({ primaryAccountId: "c", lastActiveAccountId: "gone" }), 20);
  assert.equal(selected({ primaryAccountId: "gone" }), 10);
  assert.equal(selected({ accounts: accounts.map(a => ({ ...a, enabled: false })) }), 0);
  for (const data of [null, {}, { pool: {} }, { pool: { accounts: [null] } }]) {
    assert.ok(parseAgyStatus(data).message);
    assert.deepEqual(labels(parseAgyStatus(data)), []);
  }
});

test("window labels, countdowns and bar colors include boundary values", () => {
  assert.deepEqual([18000, WEEK, 5400, 37, 0, NaN].map(formatWindowLabel), ["5h", "7d", "90m", "37s", "—", "—"]);
  assert.equal(formatCountdown(null, NOW), "重置时间未知");
  assert.equal(formatCountdown(NOW, NOW), "已到重置时间");
  assert.equal(formatCountdown(NOW + 1000, NOW), "不足1分钟");
  assert.equal(formatCountdown(NOW + 60000, NOW), "还剩 1分钟");
  assert.equal(formatCountdown(NOW + 8100000, NOW), "还剩 2小时15分");
  assert.equal(formatCountdown(NOW + 99 * HOUR * 1000, NOW), "还剩 4天3小时");
  assert.deepEqual([0, 19, 20, 49, 50, 100, null].map(pickBarTone),
    ["red", "red", "amber", "amber", "green", "green", "neutral"]);
});

function nodes(tree) {
  if (!tree || typeof tree !== "object") return [];
  return [tree, ...tree.children.flatMap(nodes)];
}

function words(tree) {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  return tree?.children?.map(words).join("") ?? "";
}

function control(tree, className) {
  return nodes(tree).find(node => node.props.className === className);
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function startStore(f) {
  const controller = f.plugin.__internals.createController(f.ctx);
  const stop = controller.start();
  const unsubscribe = controller.subscribe(() => {});
  return { ...controller, stop, unsubscribe };
}

test("the quota card shows the existing sidebar surface rather than tinting or blurring it", () => {
  const f = fixture();
  f.plugin.apply(f.ctx);
  const css = [...f.styles][0].textContent;
  const card = css.match(/\[data-sidebar-quota="card"\]\s*\{([^}]+)\}/)?.[1] ?? "";
  assert.match(card, /background:\s*transparent\s*;/);
  assert.doesNotMatch(card, /backdrop-filter|background-color|box-shadow/);
  assert.match(css, /\.sq-body\s*\{[^}]*background:\s*transparent\s*;/);
  f.dispose();
});

test("slot mounts once, shares reads, renders accessible card, details and compact meters, then disposes", async () => {
  const f = fixture();
  f.plugin.apply(f.ctx);
  assert.deepEqual(json(f.slots[0].spec), { name: "sidebar.footer.action", id: "sidebar-quota", order: 10 });
  assert.equal([...f.styles][0].dataset.plugin, "dsh-sidebar-quota");
  assert.equal(f.urls.length, 0);
  const card = f.mount();
  const rail = f.mount();
  card.draw(true);
  rail.draw(false);
  await settled();
  assert.equal(f.urls.length, 1);
  assert.deepEqual(f.calls, [
    ["/api", "codex-subscription/status", {}], ["/api", "codex-subscription/usage", { force: false }]
  ]);
  let tree = card.draw();
  assert.equal(tree.props["data-sidebar-quota"], "card");
  assert.equal(words(control(tree, "sq-heading")), "剩余额度");
  const groups = nodes(tree).filter(n => n.props.className === "sq-group");
  assert.deepEqual(groups.map(group => words(control(group, "sq-label"))), ["Codex", "Gemini", "Claude", "DeepSeek 钱包"]);
  const [codex, gemini, , wallet] = groups;
  assert.equal(words(control(wallet, "sq-note")), "账户服务不可用");
  assert.deepEqual(groups.map(group => nodes(group).filter(n => n.props.className === "sq-window").map(w =>
    [words(control(w, "sq-win-tag")), words(control(w, "sq-win-pct"))])), [
    [["5h", "87%"], ["7d", "19%"]], [["5h", "33%"], ["7d", "18%"]], [["7d", "76%"]], []
  ]);
  assert.equal(control(codex, "sq-countdown"), undefined);
  assert.equal(control(codex, "sq-reset"), undefined);
  assert.equal(control(tree, "sq-body").props["data-sq-summary"], "");
  assert.equal(words(control(tree, "sq-toggle")), "详情");
  assert.match(control(tree, "sq-refresh").props.title, /最近同步/);
  assert.match(gemini.props.title, /5h 剩余 33% · 待刷新/);
  assert.equal(control(tree, "sq-detail"), undefined);
  control(tree, "sq-toggle").props.onClick();
  tree = card.draw(true);
  assert.equal(control(tree, "sq-body").tag, "div");
  assert.equal(control(tree, "sq-toggle").props["aria-controls"], control(tree, "sq-body").props.id);
  assert.equal(control(tree, "sq-toggle").props["aria-expanded"], true);
  assert.equal(words(control(tree, "sq-toggle")), "收起");
  assert.equal(control(tree, "sq-body").props["data-sq-summary"], undefined);
  assert.equal(words(control(tree, "sq-countdown")), "还剩 2小时15分");
  assert.equal(words(control(tree, "sq-detail")),
    `5h · ${new Date(NOW + 8100000).toLocaleString()} · 7d · ${new Date(NOW + 51 * HOUR * 1000).toLocaleString()}`);
  assert.match(words(tree), /待刷新/);
  control(tree, "sq-toggle").props.onClick();
  assert.equal(control(card.draw(true), "sq-toggle").props["aria-expanded"], false);
  const compact = rail.draw(false);
  assert.equal(compact.tag, "button");
  assert.match(compact.props.title, /Codex[\s\S]*87%[\s\S]*Gemini[\s\S]*Claude/);
  assert.deepEqual(nodes(compact).filter(n => n.props.className === "sq-fill").map(n => n.props.style.width), ["19%", "18%"]);
  compact.props.onClick();
  control(card.draw(true), "sq-refresh").props.onClick();
  await settled();
  assert.deepEqual(f.urls.map(r => r.init.method), ["GET", "POST", "GET"]);
  assert.equal(f.calls.at(-1)[2].force, true);
  assert.equal(f.timers.size, 3); // One shared poll plus a minute clock for each view.
  assert.equal(f.document.count(), 3);
  rail.unmount();
  assert.equal(f.timers.size, 2);
  assert.equal(f.document.count(), 2);
  card.unmount();
  assert.equal(f.timers.size, 0);
  assert.equal(f.document.count(), 1); // Only the controller's visibility listener remains.
  f.dispose();
  for (const target of [f.document, f.window, f.connectionEvents]) assert.equal(target.count(), 0);
  assert.equal(f.styles.size, 0);
  assert.equal(f.slots.length, 0);
});

test("poll uses ETag, 304 preserves snapshot, manual POST precedes unconditional GET and replaces validators", async () => {
  const f = fixture();
  f.handlers.fetch = async (_url, init) => {
    if (init.method === "POST") return response({}, 503);
    if (init.headers["If-None-Match"]) return response(null, 304);
    return response(status, 200, f.urls.length === 1 ? '"one"' : null);
  };
  const store = startStore(f);
  await settled();
  const initial = store.getSnapshot().agy;
  await f.advance(900000);
  assert.equal(f.urls[1].init.headers["If-None-Match"], '"one"');
  assert.equal(store.getSnapshot().agy, initial);
  await store.refresh(true);
  const [, , post, get] = f.urls;
  assert.equal(post.url, "http://dsh.local/plugins/agy-link/pool/refresh-quota");
  assert.equal(post.init.method, "POST");
  assert.equal(post.init.body, "{}");
  assert.equal(post.init.headers["Content-Type"], "application/json");
  assert.equal(get.url, "http://dsh.local/plugins/agy-link/status");
  assert.deepEqual(json(get.init.headers), {});
  assert.deepEqual(f.calls.at(-1)[2], { force: true });
  await store.refresh();
  assert.deepEqual(json(f.urls.at(-1).init.headers), {});
  store.stop();
});

test("an AGY reset deadline crossed during a 304 changes the tooltip while preserving its percent", async () => {
  const f = fixture();
  const almostDue = { google: { remainingFraction: 0.42, resetTime: new Date(NOW + 30000).toISOString() } };
  f.handlers.fetch = async (_url, init) => init.headers["If-None-Match"]
    ? response(null, 304) : response({ pool: { accounts: [account("a", almostDue)] } });
  f.plugin.apply(f.ctx);
  const view = f.mount();
  view.draw(false);
  await settled();
  assert.match(view.draw(false).props.title, /Gemini\n5h 剩余 42% · 不足1分钟/);
  await f.advance(60000);
  assert.equal(f.urls.length, 1); // Only the local clock can invalidate this render.
  assert.equal(f.calls.length, 2);
  assert.match(view.draw(false).props.title, /Gemini\n5h 剩余 42% · 待刷新/);
  await f.advance(840000);
  assert.equal(f.urls[1].init.headers["If-None-Match"], '"one"');
  assert.match(view.draw(false).props.title, /Gemini\n5h 剩余 42% · 待刷新/);
  view.unmount();
  f.dispose();
});

test("hidden mounts and hidden polls are quiet; resume reads only when older than 15m", async () => {
  const f = fixture();
  f.visible(false);
  const store = startStore(f);
  await f.advance(1800000);
  assert.equal(f.urls.length, 0);
  f.visible(true);
  await settled();
  f.visible(false);
  await f.advance(900000);
  f.visible(true);
  await settled();
  assert.equal(f.urls.length, 1);
  f.visible(false);
  await f.advance(900001);
  assert.equal(f.calls.length, 2);
  f.visible(true);
  await settled();
  assert.equal(f.urls.length, 2);
  f.connectionEvents.emit("connection/reset");
  await settled();
  f.window.emit("codex-subscription:usage-loaded");
  await settled();
  assert.equal(f.calls.length, 8);
  assert.equal(f.urls.length, 2);
  f.visible(false);
  f.window.emit("codex-subscription:usage-loaded");
  f.visible(true);
  await settled();
  assert.equal(f.calls.length, 10);
  store.unsubscribe();
  await f.advance(1800000);
  assert.equal(f.urls.length, 3);
  store.stop();
});

test("queued force survives a simultaneous mount and subsequent clicks without parallel requests", async () => {
  const f = fixture();
  const pending = deferred();
  f.handlers.fetch = () => f.urls.length === 1 ? pending.promise : Promise.resolve(response());
  const store = startStore(f);
  const first = store.refresh(true);
  const second = store.refresh(true);
  await settled();
  assert.deepEqual(f.urls.map(r => r.init.method), ["GET"]);
  assert.deepEqual(f.calls.filter(c => c[1].endsWith("/usage")).map(c => c[2].force), [false, true]);
  const duringSlowAgy = store.refresh(true);
  assert.equal(duringSlowAgy, first);
  await settled();
  assert.equal(f.calls.length, 4);
  pending.resolve(response());
  await Promise.all([first, second]);
  assert.deepEqual(f.urls.map(r => r.init.method), ["GET", "POST", "GET"]);
  assert.equal(store.getSnapshot().busy, false);
  store.stop();
});

test("settings uses plugin title, supports date navigation, trends, empty days and model details", async () => {
  const f = fixture();
  const row = { model: "example-a", total: 1300, input: 100, output: 300, read: 900, write: 0, calls: 2 };
  const day = { ...row, date: "2026-01-01", groups: [{ provider: "openai-codex", total: 1300, models: [row] }] };
  f.handlers.tokens = async () => ok({ status: "ready", today: day.date, timeZone: "Asia/Shanghai", daily: [day], groups: day.groups });
  f.plugin.apply(f.ctx);
  const section = f.slots.find(entry => entry.spec.name === "settings.section");
  assert.equal(section.spec.label(), "侧栏订阅额度");
  assert.equal(section.spec.id, f.slots.find(entry => entry.spec.name === "settings.section.icon").spec.id);
  const panel = f.mount("settings.section");
  const draw = () => panel.draw(true);
  const byLabel = label => nodes(draw()).find(n => n.props["aria-label"] === label);
  const bars = () => nodes(draw()).filter(n => n.props.className === "sq-col");
  draw(); await settled();
  assert.match(words(draw()), /当日 Token1,300.*90.0%.*Codex.*example-a/);
  assert.equal(bars().length, 7);
  byLabel("前一天").props.onClick();
  assert.equal(byLabel("选择日期").props.value, "2025-12-31");
  assert.match(words(draw()), /当天没有可统计/);
  nodes(draw()).find(n => n.tag === "button" && words(n) === "30 天").props.onClick();
  assert.equal(bars().length, 30);
  bars().at(-1).props.onClick();
  assert.equal(byLabel("后一天").props.disabled, true);
  byLabel("选择日期").props.onChange({target:{value:"2024-02-29"}});
  assert.equal(bars().at(-1).props["aria-pressed"],true);
  assert.match(words(draw()), /2024-01-31.*2024-02-29/);
  f.handlers.tokens = async () => { throw new Error("offline"); };
  const refresh = () => nodes(draw()).find(n => n.tag === "button" && words(n) === "刷新").props.onClick();
  await refresh();
  assert.match(words(draw()), /刷新失败.*2024-02-29/);
  f.handlers.tokens = async () => ({ ok:false, error:{code:"forbidden"} });
  await refresh();
  assert.match(words(draw()), /所有者/);
  assert.equal(bars().length,0);
  panel.unmount(); f.dispose();
  assert.equal(f.slots.length, 0);
});

test("local token details keep quota state and refresh without querying providers", async () => {
  const f = fixture();
  const row = { model: "example-model", total: 1234, input: 100, output: 34, read: 1100, write: 0 };
  f.handlers.tokens = async () => ok({ status: "ready", total: 1234, calls: 1, missing: 1,
    groups: [{ provider: "openai-codex", total: 1234, models: [row] }] });
  f.plugin.apply(f.ctx);
  const card = f.mount();
  card.draw(true);
  await settled();
  const upstream = () => [f.calls.length, f.qwenCalls.length, f.urls.length];
  const before = upstream();
  control(card.draw(true), "sq-toggle").props.onClick();
  const button = control(card.draw(true), "sq-total");
  assert.match(words(button), /本机累计 Token≥ 1,234/);
  button.props.onClick();
  await settled();
  assert.match(words(card.draw(true)), /Codex1,234example-model1,234.*缓存读取1,100/);
  await control(card.draw(true), "sq-refresh").props.onClick();
  assert.equal(f.usageCalls.length, 3);
  assert.deepEqual(upstream(), before);
  control(card.draw(true), "sq-toggle").props.onClick();
  assert.equal(words(control(card.draw(true), "sq-toggle")), "收起");
  card.unmount();
  f.dispose();
});

test("a reset during Codex RPC refreshes through the new transport and suppresses stale completion", async () => {
  const f = fixture();
  const pending = deferred();
  f.handlers.rpc = () => pending.promise;
  const store = startStore(f);
  await settled();
  assert.deepEqual(labels(store.getSnapshot().agy), ["Gemini", "Claude"]);
  const nextCalls = [];
  f.ctx.get = () => ({ rpc: { async call(...args) {
    if (args[1] === "dsh-sidebar-quota/qwen-token-plan") return f.handlers.qwen(...args);
    if (args[1] === "dsh-sidebar-quota/token-usage") return f.handlers.tokens(...args);
    nextCalls.push(args);
    return ok({ authenticated: false });
  } } });
  f.connectionEvents.emit("connection/reset");
  pending.resolve(signedIn);
  await settled();
  assert.equal(nextCalls.length, 1);
  assert.equal(f.calls.length, 1);
  assert.equal(store.getSnapshot().codex.message, "未登录");
  assert.equal(store.getSnapshot().busy, false);
  store.stop();
});

test("missing plugin, rejected RPC, signed-out status and invalid HTTP all recover independently", async () => {
  const f = fixture();
  const get = f.ctx.get;
  f.ctx.get = () => undefined;
  const store = startStore(f);
  await settled();
  assert.match(store.getSnapshot().codex.message, /连接不可用/);
  assert.deepEqual(labels(store.getSnapshot().agy), ["Gemini", "Claude"]);
  f.ctx.get = get;
  f.handlers.rpc = async () => { throw Error("offline"); };
  f.handlers.fetch = async () => response(null, 503);
  await store.refresh();
  assert.equal(store.getSnapshot().codex.message, "offline");
  assert.match(store.getSnapshot().agy.message, /503/);
  assert.deepEqual(labels(store.getSnapshot().agy), ["Gemini", "Claude"]);
  f.handlers.rpc = async () => ok({ authenticated: false });
  f.handlers.fetch = async () => response(null, 304);
  await store.refresh();
  assert.equal(store.getSnapshot().codex.message, "未登录");
  assert.equal(f.calls.filter(c => c[1].endsWith("usage")).length, 0);
  assert.equal(store.getSnapshot().agy.message, undefined);
  store.stop();
});

test("Qwen monthly quota appears in the card and compact rail; sign-out clears its prior value", async () => {
  const f = fixture();
  f.handlers.qwen = async () => ok({ status: "ready", windows: [
    { period: "monthly", percent: 37.25, resetsAt: NOW + HOUR * 1000 },
    { period: "weekly", percent: null, resetsAt: null }
  ] });
  f.plugin.apply(f.ctx);
  const view = f.mount();
  view.draw(true);
  await settled();
  const [channel, method, payload, signal] = f.qwenCalls[0];
  assert.equal(channel, "/api");
  assert.equal(method, "dsh-sidebar-quota/qwen-token-plan");
  assert.deepEqual(json(payload), {});
  assert.equal(signal.aborted, false);
  const qwen = nodes(view.draw(true)).find(n => n.props.title?.startsWith("Qwen Token Plan\n"));
  assert.match(words(qwen), /1mo.*37\.25%/);
  const rail = view.draw(false);
  assert.match(rail.props.title, /Qwen Token Plan\n1mo 剩余 37\.25%/);
  assert.deepEqual(nodes(rail).filter(n => n.props.className === "sq-fill").map(n => n.props.style.width), ["19%", "18%", "37.25%"]);
  f.handlers.qwen = async () => ok({ status: "signed-out", windows: [] });
  rail.props.onClick();
  await settled();
  const next = view.draw(true);
  assert.match(words(next), /未登录.*去授权/);
  assert.doesNotMatch(words(next), /37\.25%/);
  view.unmount();
  f.dispose();
});

test('expired Qwen sign-in is opt-in; shares one link, updates after success and stores preferences only', async () => {
  const f = fixture();
  const opened = [], stored = new Map();
  const url = 'https://platform.qianwenai.com/verify?test=fixture';
  f.window.localStorage = { getItem: k => stored.get(k), setItem: (k, v) => stored.set(k, v) };
  f.window.open = (...args) => opened.push(args);
  let ready = false;
  const windows = [{ period: 'monthly', percent: 65 }];
  f.handlers.qwen = async (_, method) => {
    if (method.endsWith('-auto')) return ok({ phase: 'waiting', url, initiated: true, expiresAt: NOW + 90000 });
    if (method.endsWith('-check')) { ready = true; return ok({ phase: 'success' }); }
    return ok(ready ? { status: 'ready', windows } : { status: 'expired', previous: { at: NOW, windows }, canAuto: true });
  };
  f.plugin.apply(f.ctx);
  const panel = f.mount('settings.section'), view = f.mount();
  panel.draw(); view.draw(true); await settled();
  assert.match(words(view.draw(true)), /授权过期.*去授权.*上次额度.*65%/);
  assert.equal(f.qwenCalls.length, 1);
  const toggles = nodes(panel.draw()).filter(n => n.props.type === 'checkbox');
  assert.equal(toggles.length, 2);
  assert(toggles.every(n => !n.props.checked));
  assert(toggles[1].props.disabled);
  toggles[0].props.onChange({target:{checked:true}});
  const autoOpen = nodes(panel.draw()).filter(n => n.props.type === 'checkbox')[1];
  assert(!autoOpen.props.disabled);
  autoOpen.props.onChange({target:{checked:true}});
  assert.equal(opened.length,0);
  await nodes(panel.draw()).find(n=>n.tag==='button' && words(n)==='检查状态').props.onClick();
  await settled();
  assert.deepEqual(opened, [[url, '_blank', 'noopener,noreferrer']]);
  assert.equal(nodes(panel.draw()).find(n => n.tag === 'a').props.href, url);
  assert.match(words(view.draw(true)), /等待确认.*打开授权页/);
  assert.deepEqual(JSON.parse([...stored.values()][0]), {auto:true,open:true});
  await f.advance(2400);
  assert.match(words(panel.draw()), /已登录/);
  assert.doesNotMatch(words(view.draw(true)), /上次额度|去授权/);
  assert.match(words(view.draw(true)), /65%/);
  assert.equal(opened.length, 1);
  assert.equal(f.qwenCalls.length, 5);
  view.unmount(); panel.unmount(); f.dispose();
  assert.equal(f.timers.size,0);
});

test('Qwen network errors and explicit sign-out never start automatic login, manual confirmation has a fallback link', async () => {
  const f = fixture();
  f.window.localStorage = { getItem: () => '{"auto":true,"open":true}' };
  f.window.open = () => { throw Error('blocked'); };
  let status = 'network';
  f.handlers.qwen = async (_, method) => method.endsWith('-start') ? ok({phase:'waiting',initiated:true,url:'https://platform.qianwenai.com/signin',expiresAt:NOW+90000})
    : method.endsWith('-cancel') ? ok({phase:'cancelled'}) : ok({status});
  f.plugin.apply(f.ctx);
  const panel = f.mount('settings.section'); panel.draw(); await settled();
  assert.match(words(panel.draw()),/网络异常/);
  const click = label => nodes(panel.draw()).find(n=>n.tag==='button' && words(n)===label).props.onClick();
  status='signed-out'; await click('检查状态');
  assert.equal(f.qwenCalls.length,2);
  await click('去授权');
  assert.match(words(panel.draw()),/打开授权页/);
  await click('停止等待');
  await f.advance(4000);
  assert.equal(f.qwenCalls.length,4);
  assert.match(words(panel.draw()), /已停止等待/);
  assert.doesNotMatch(words(panel.draw()),/打开授权页/);
  panel.unmount(); f.dispose();
});

test('sidebar retry opens the QianWen account link after a blocked first response', async () => {
  const f=fixture(), opened=[];
  const url='https://account.qianwenai.com/device/verify?app_type=test&lang=zh&auth_token=fixture&oauth_callback=mock';
  f.window.open=(...args)=>opened.push(args);
  let attempts=0;
  f.handlers.qwen=async (_,method)=>{
    if (!method.endsWith('-start')) return ok({status:'expired'});
    return ok(++attempts===1 ? {phase:'blocked-link'} : {phase:'waiting',initiated:true,url,expiresAt:NOW+214000});
  };
  f.plugin.apply(f.ctx);const view=f.mount();view.draw(true);await settled();
  const click=label=>nodes(view.draw(true)).find(n=>n.tag==='button'&&words(n)===label).props.onClick();
  await click('去授权'); assert.match(words(view.draw(true)),/授权链接被拦截/);assert.equal(opened.length,0);
  await click('重试'); assert.deepEqual(opened,[[url,'_blank','noopener,noreferrer']]);
  assert.match(words(view.draw(true)),/等待确认.*打开授权页/);
  assert.equal(nodes(view.draw(true)).find(n=>n.tag==='a').props.href,url);
  view.unmount();f.dispose();
});

test('automatic sign-in without opening tabs and post-confirmation refresh errors remain recoverable', async () => {
  const f=fixture(); let calls=0, opened=0;
  f.window.localStorage={getItem:()=>'{"auto":true,"open":false}'};
  f.window.open=()=>{opened++;};
  f.handlers.qwen=async (_,method)=>{
    if(method.endsWith('-auto'))return ok({phase:'waiting',initiated:true,url:'https://platform.qianwenai.com/verify',expiresAt:NOW+30000});
    if(method.endsWith('-check'))return ok({phase:'success'});
    calls++;return ok(calls===1?{status:'expired',canAuto:true}:calls===2?{status:'timeout'}:{status:'ready',windows:[{period:'weekly',percent:30}]});
  };
  f.plugin.apply(f.ctx); const panel=f.mount('settings.section');panel.draw();await settled();
  assert.match(words(panel.draw()), /等待确认/);assert.equal(opened,0);
  await f.advance(2500);assert.match(words(panel.draw()),/已授权，额度刷新失败/);
  await nodes(panel.draw()).find(n=>n.tag==='button'&&words(n)==='检查状态').props.onClick();
  assert.match(words(panel.draw()),/已登录/);assert.equal(opened,0);
  panel.unmount();f.dispose();
});

function untilAborted(signal) {
  return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
}

test("5s status timeout covers JSON body; best-effort POST timeout at 15s still runs GET", async () => {
  const f = fixture();
  f.handlers.fetch = async (_url, init) => ({
    ...response(), json: () => untilAborted(init.signal)
  });
  const store = startStore(f);
  await settled();
  await f.advance(4999);
  assert.equal(f.urls[0].init.signal.aborted, false);
  await f.advance(1);
  assert.equal(f.urls[0].init.signal.aborted, true);
  assert.equal(store.getSnapshot().agy.message, "请求超时");
  f.handlers.fetch = async (_url, init) => init.method === "POST" ? untilAborted(init.signal) : response();
  const done = store.refresh(true);
  await settled();
  await f.advance(14999);
  assert.equal(f.urls.length, 2);
  await f.advance(1);
  await done;
  assert.equal(f.urls[1].init.signal.aborted, true);
  assert.deepEqual(labels(store.getSnapshot().agy), ["Gemini", "Claude"]);
  store.stop();
});

test("disposing in flight aborts HTTP, cancels queued work and ignores late RPC completions", async () => {
  const f = fixture();
  const pending = deferred();
  f.handlers.rpc = () => pending.promise;
  f.handlers.fetch = (_url, init) => untilAborted(init.signal);
  f.plugin.apply(f.ctx);
  const view = f.mount();
  view.draw(true);
  await settled();
  control(view.draw(true), "sq-refresh").props.onClick();
  f.dispose();
  pending.resolve(signedIn);
  await settled();
  assert.equal(f.urls[0].init.signal.aborted, true);
  assert.equal(f.calls.length, 1);
  assert.equal(f.urls.length, 1);
  f.connectionEvents.emit("connection/reset");
  f.window.emit("codex-subscription:usage-loaded");
  await f.advance(120000);
  view.unmount();
  assert.equal(f.calls.length, 1);
  assert.equal(f.urls.length, 1);
  assert.equal(f.timers.size, 0);
  assert.equal(f.styles.size, 0);
  assert.equal(f.slots.length, 0);
});
