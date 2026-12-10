window.__ModuleLoader__.load({
  id: "dsh-sidebar-quota",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    const React = require("react");
    const name = "sidebar-quota";
    const inject = ["slots", "connection"];
    const h = React.createElement;
    const HOUR = 3600;
    const DAY = 24 * HOUR;
    const AUTO_POLL_MS = 15 * 60 * 1000;
    const empty = (message) => ({ rows: [], message });

    function formatWindowLabel(seconds) {
      if (!Number.isFinite(seconds) || seconds <= 0) return "—";
      for (const [unit, suffix] of [[DAY, "d"], [HOUR, "h"], [60, "m"]]) {
        if (seconds % unit === 0) return seconds / unit + suffix;
      }
      return seconds + "s";
    }

    function formatCountdown(resetsAt, now = Date.now()) {
      if (!Number.isFinite(resetsAt)) return "重置时间未知";
      if (resetsAt <= now) return "已到重置时间";
      const minutes = Math.ceil((resetsAt - now) / 60000);
      const hours = Math.floor(minutes / 60);
      const days = Math.floor(hours / 24);
      if (days) return days + "d" + (hours % 24) + "h 后重置";
      if (hours) return hours + "h" + (minutes % 60) + "m 后重置";
      return minutes + "m 后重置";
    }

    function pickBarTone(percent) {
      if (!Number.isFinite(percent)) return "neutral";
      return percent >= 50 ? "green" : percent >= 20 ? "amber" : "red";
    }

    function validDate(ms) {
      return Number.isFinite(new Date(ms).getTime()) ? ms : null;
    }

    function codexWindows(limit) {
      if (!Array.isArray(limit?.windows)) return [];
      return limit.windows.filter(w => Number.isFinite(w?.remainingPercent) &&
        w.remainingPercent >= 0 && w.remainingPercent <= 100 &&
        Number.isFinite(w.windowSeconds) && w.windowSeconds > 0
      ).map(w => ({
        seconds: w.windowSeconds,
        percent: Math.round(w.remainingPercent),
        resetsAt: Number.isFinite(w.resetsAt)
          ? validDate(w.resetsAt < 1e12 ? w.resetsAt * 1000 : w.resetsAt) : null
      })).sort((a, b) => a.seconds - b.seconds);
    }

    function codexStatusIssue(status) {
      if (status?.ok !== true) return status?.error?.message || "Codex 状态不可用";
      if (status.value?.authenticated === false) return "未登录";
      if (status.value?.authenticated !== true) return "Codex 状态不可用";
      return null;
    }

    function parseCodexUsage(status, usage) {
      const issue = codexStatusIssue(status);
      if (issue) return empty(issue);
      if (usage?.ok !== true) return empty(usage?.error?.message || "Codex 额度不可用");
      const limits = usage.value?.rateLimits;
      if (!Array.isArray(limits)) return empty("暂无额度数据");
      let fallback;
      for (const limit of limits) {
        const windows = codexWindows(limit);
        if (!windows.length) continue;
        if (String(limit.id).toLowerCase() === "codex") {
          return { rows: [{ label: "Codex", windows }] };
        }
        fallback ??= windows;
      }
      return fallback ? { rows: [{ label: "Codex", windows: fallback }] } : empty("暂无额度数据");
    }

    function isResetting(w, now) {
      return w.percent < 100 && Number.isFinite(w.resetsAt) && w.resetsAt <= now;
    }

    function parseAgyStatus(data, now = Date.now()) {
      const pool = data?.pool;
      if (!Array.isArray(pool?.accounts)) return empty("账户池不可用");
      const accounts = pool.accounts.filter(a => a && typeof a === "object");
      const byId = id => id == null ? undefined : accounts.find(a => a.id === id);
      const active = byId(pool.lastActiveAccountId) ?? byId(pool.primaryAccountId) ??
        accounts.find(a => a.enabled === true) ?? accounts[0];
      if (!active) return empty("暂无账户");
      const rows = [];
      for (const [family, label] of [["google", "Gemini"], ["anthropic", "Claude"], ["argon", "Argon"]]) {
        const quota = active.quotas?.[family];
        const windows = [];
        for (const [seconds, fraction, reset] of [
          [5 * HOUR, quota?.remainingFraction, quota?.resetTime],
          [7 * DAY, quota?.weeklyFraction, quota?.weeklyResetTime]
        ]) {
          if (!Number.isFinite(fraction)) continue;
          const w = {
            seconds,
            percent: Math.max(0, Math.min(100, Math.round(fraction * 100))),
            resetsAt: typeof reset === "string" ? validDate(Date.parse(reset)) : null
          };
          windows.push({ ...w, resetting: isResetting(w, now) });
        }
        if (windows.length) rows.push({ label, windows });
      }
      return rows.length ? { rows } : empty("暂无额度数据");
    }

    function createController(ctx) {
      const listeners = new Set();
      const requests = new Map();
      const activeHttp = new Map();
      let disposed = false;
      let interval = null;
      let lastPoll = null;
      let manualRefresh = null;
      let etag = null;
      let cachedAgy = null;
      let snapshot = {
        codex: empty("等待读取"), agy: empty("等待读取"), busy: false, syncedAt: null
      };

      function publish(changes) {
        if (disposed) return;
        snapshot = { ...snapshot, ...changes, busy: requests.size > 0 };
        for (const notify of listeners) notify();
      }

      async function http(path, init, timeout, consume) {
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), timeout);
        activeHttp.set(abort, timer);
        try {
          const origin = globalThis.location?.origin ?? "";
          const response = await fetch(origin + "/plugins/agy-link/" + path, {
            ...init, signal: abort.signal, cache: "no-store"
          });
          return await consume(response);
        } finally {
          clearTimeout(timer);
          activeHttp.delete(abort);
        }
      }

      async function readAgy(force) {
        if (force) {
          try {
            await http("pool/refresh-quota", {
              method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
            }, 15000, response => response.text());
          } catch {
            // The pool can still serve its last snapshot after a refresh times out.
          }
        }
        if (disposed) return;
        const headers = {};
        if (!force && etag) headers["If-None-Match"] = etag;
        return http("status", { method: "GET", headers }, 5000, async response => {
          if (response.status === 304 && cachedAgy) return cachedAgy;
          if (!response.ok) throw new Error("AGY HTTP " + response.status);
          const parsed = parseAgyStatus(await response.json());
          if (!disposed) {
            cachedAgy = parsed;
            etag = response.headers.get("etag");
          }
          return parsed;
        });
      }

      async function readCodex(job) {
        const rpc = ctx.get("connection")?.rpc;
        if (!rpc) throw new Error("Codex 连接不可用");
        const status = await rpc.call("/api", "codex-subscription/status", {});
        if (disposed || job.invalidated) return;
        if (codexStatusIssue(status)) return parseCodexUsage(status);
        const usage = await rpc.call("/api", "codex-subscription/usage", { force: job.force });
        return parseCodexUsage(status, usage);
      }

      // One request per provider. A manual click during a passive read earns one
      // trailing forced read. Repeated clicks during either phase coalesce.
      function refreshSource(source, force = false, invalidate = false) {
        const current = requests.get(source);
        if (current) {
          current.nextForce ||= force && !current.force;
          current.invalidated ||= invalidate;
          return current.promise;
        }
        const job = { force, nextForce: false, invalidated: false };
        requests.set(source, job);
        job.promise = Promise.resolve().then(async () => {
          try {
            while (!disposed) {
              try {
                const value = await (source === "agy" ? readAgy(job.force) : readCodex(job));
                if (!disposed && !job.invalidated) {
                  publish({ [source]: value, syncedAt: value.rows.length ? Date.now() : snapshot.syncedAt });
                }
              } catch (err) {
                const message = err?.name === "AbortError" ? "请求超时" : String(err?.message || "读取失败");
                const previous = source === "agy" ? cachedAgy : null;
                publish({ [source]: previous?.rows.length ? { ...previous, message } : empty(message) });
              }
              if (!job.nextForce && !job.invalidated) break;
              job.force = job.nextForce;
              job.nextForce = false;
              job.invalidated = false;
            }
          } finally {
            requests.delete(source);
            publish({});
          }
        });
        publish({});
        return job.promise;
      }

      function refresh(force = false) {
        if (disposed) return Promise.resolve();
        if (manualRefresh) return manualRefresh;
        lastPoll = Date.now();
        const done = Promise.all([refreshSource("codex", force), refreshSource("agy", force)]);
        if (!force) return done;
        manualRefresh = done.finally(() => { manualRefresh = null; });
        return manualRefresh;
      }

      function stopPolling() {
        clearInterval(interval);
        interval = null;
      }

      function updatePolling() {
        if (disposed || !listeners.size || document.visibilityState === "hidden") {
          stopPolling();
          return;
        }
        if (interval === null) interval = setInterval(() => {
          if (document.visibilityState !== "hidden") void refresh();
        }, AUTO_POLL_MS);
        if (lastPoll === null || Date.now() - lastPoll > AUTO_POLL_MS) void refresh();
      }

      function subscribe(notify) {
        if (disposed) return () => {};
        listeners.add(notify);
        if (listeners.size === 1) updatePolling();
        return () => {
          listeners.delete(notify);
          if (!listeners.size) stopPolling();
        };
      }

      function codexChanged() {
        if (disposed) return;
        if (document.visibilityState === "hidden" || !listeners.size) {
          lastPoll = null;
          return;
        }
        void refreshSource("codex", false, true);
      }

      function start() {
        const offReset = ctx.on("connection/reset", codexChanged);
        window.addEventListener("codex-subscription:usage-loaded", codexChanged);
        document.addEventListener("visibilitychange", updatePolling);
        return () => {
          disposed = true;
          stopPolling();
          listeners.clear();
          if (typeof offReset === "function") offReset();
          window.removeEventListener("codex-subscription:usage-loaded", codexChanged);
          document.removeEventListener("visibilitychange", updatePolling);
          for (const [abort, timer] of activeHttp) {
            clearTimeout(timer);
            abort.abort();
          }
          activeHttp.clear();
        };
      }

      return { start, subscribe, getSnapshot: () => snapshot, refresh };
    }

    const css = `
      [data-slot="sidebar.footer.action"]:has([data-sidebar-quota]),
      :has(> [data-slot="sidebar.footer.action"] [data-sidebar-quota]) {
        max-height: none !important;
        overflow: visible !important;
      }
      [data-sidebar-quota] {
        --sq-text: var(--dsw-alias-label-primary, CanvasText);
        --sq-secondary: var(--dsw-alias-label-secondary, var(--sq-text));
        --sq-caption: var(--dsw-alias-label-caption, var(--sq-secondary));
        --sq-line: var(--dsw-alias-border-l3, color-mix(in srgb, currentColor 16%, transparent));
        --sq-hover: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 7%, transparent));
        --sq-radius: var(--dsw-radius-md, 8px);
        box-sizing: border-box; min-width: 0; max-width: 100%; color: var(--sq-text);
        font: inherit; font-size: 12px; line-height: 1.25; font-variant-numeric: tabular-nums;
      }
      [data-sidebar-quota] *, [data-sidebar-quota] *::before { box-sizing: border-box; }
      [data-sidebar-quota="card"] {
        width: 100%; margin-bottom: 6px; padding: 6px 9px; border: 1px solid var(--sq-line);
        border-radius: var(--sq-radius); overflow: visible;
      }
      [data-sidebar-quota] button, button[data-sidebar-quota="rail"] {
        appearance: none; background: transparent; border: 0; color: inherit; margin: 0;
        cursor: pointer; font: inherit; border-radius: var(--sq-radius);
      }
      [data-sidebar-quota] button:hover, button[data-sidebar-quota="rail"]:hover { background: var(--sq-hover); }
      [data-sidebar-quota] button:focus-visible, button[data-sidebar-quota="rail"]:focus-visible {
        outline: 2px solid currentColor; outline-offset: -2px;
      }
      [data-sidebar-quota] .sq-head {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        margin-bottom: 4px; color: var(--sq-secondary); font-size: 12px; font-weight: 600;
      }
      [data-sidebar-quota] .sq-refresh { display: grid; place-items: center; width: 22px; height: 18px; padding: 0; }
      [data-sidebar-quota] [aria-busy="true"] svg { animation: sq-quota-spin 1.4s linear infinite; }
      @keyframes sq-quota-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) { [data-sidebar-quota] [aria-busy="true"] svg { animation: none; } }
      [data-sidebar-quota] .sq-body { display: grid; gap: 5px; width: 100%; padding: 0; text-align: start; overflow: visible; }
      [data-sidebar-quota] .sq-group {
        display: grid; gap: 3px; padding-top: 5px; border-top: 1px solid var(--sq-line);
      }
      [data-sidebar-quota] .sq-group:first-child { padding-top: 0; border-top: 0; }
      [data-sidebar-quota] .sq-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      [data-sidebar-quota] .sq-label { flex: none; font-size: 12px; line-height: 1.2; font-weight: 600; color: var(--sq-text); }
      [data-sidebar-quota] .sq-values { display: grid; gap: 4px; width: 100%; }
      [data-sidebar-quota] .sq-window { display: grid; gap: 2px; width: 100%; }
      [data-sidebar-quota] .sq-window-head {
        display: flex; align-items: baseline; justify-content: space-between; gap: 6px;
        font: 11.5px/1.2 var(--ds-font-family-code, ui-monospace, monospace); font-variant-numeric: tabular-nums;
      }
      [data-sidebar-quota] .sq-win-tag { color: var(--sq-secondary); font-weight: 500; }
      [data-sidebar-quota] .sq-win-pct { color: var(--sq-text); font-weight: 600; }
      [data-sidebar-quota] .sq-note, [data-sidebar-quota] .sq-detail {
        font-size: 11px; color: var(--sq-caption);
      }
      [data-sidebar-quota] .sq-note { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      [data-sidebar-quota] .sq-detail { display: block; margin-top: 1px; overflow-wrap: anywhere; }
      [data-sidebar-quota] .sq-bar { display: block; width: 100%; height: 4px; border-radius: 999px; overflow: hidden; background: var(--sq-line); }
      [data-sidebar-quota] .sq-fill { display: block; height: 100%; border-radius: inherit; transition: width 180ms ease; }
      [data-sidebar-quota] [data-tone="green"] { background: #18a875; }
      [data-sidebar-quota] [data-tone="amber"] { background: #d69319; }
      [data-sidebar-quota] [data-tone="red"] { background: #db555a; }
      button[data-sidebar-quota="rail"] {
        display: grid; align-content: center; gap: 5px; padding: 0 6px; width: 36px; height: 32px; margin-inline: auto;
      }
    `;

    function meter(percent) {
      return h("span", { className: "sq-bar", "aria-hidden": true },
        h("span", {
          className: "sq-fill", "data-tone": pickBarTone(percent),
          style: { width: (percent ?? 0) + "%" }
        }));
    }

    function displayRows(provider, data) {
      if (!data.rows.length) return [{ label: provider, windows: [], message: data.message }];
      return data.rows.map(row => ({ ...row, message: data.message }));
    }

    function resetText(w, now) {
      return isResetting(w, now) ? "待刷新" : formatCountdown(w.resetsAt, now);
    }

    function rowTitle(row, now) {
      const lines = row.windows.map(w => {
        const date = w.resetsAt === null ? "" : "（" + new Date(w.resetsAt).toLocaleString() + "）";
        return formatWindowLabel(w.seconds) + " 剩余 " + w.percent + "% · " + resetText(w, now) + date;
      });
      if (row.message) lines.push((row.windows.length ? "上次数据 · " : "") + row.message);
      return [row.label, ...lines].join("\n");
    }

    function renderRow(row, expanded, now) {
      const values = [];
      const details = [];
      for (const [i, w] of row.windows.entries()) {
        const label = formatWindowLabel(w.seconds);
        values.push(h("span", { className: "sq-window", key: i },
          h("span", { className: "sq-window-head" },
            h("span", { className: "sq-win-tag" }, label),
            h("span", { className: "sq-win-pct" }, w.percent + "%")),
          meter(w.percent)));
        details.push(label + " " + resetText(w, now));
      }
      if (row.message && values.length) details.push("上次数据 · " + row.message);
      return h("span", { key: row.label, className: "sq-group", title: rowTitle(row, now) },
        h("span", { className: "sq-row" },
          h("span", { className: "sq-label" }, row.label, row.message && values.length ? " *" : ""),
          !values.length && h("span", { className: "sq-note" }, row.message)),
        values.length > 0 && h("span", { className: "sq-values" }, values),
        expanded && details.length > 0 && h("span", { className: "sq-detail" }, details.join(" · ")));
    }

    function lowestRemaining(rows) {
      const values = rows.flatMap(row => row.windows.map(w => w.percent));
      return values.length ? Math.min(...values) : null;
    }

    function refreshIcon() {
      return h("svg", {
        width: 13, height: 13, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
        strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true
      }, h("path", { d: "M20 4v5h-5 M19.2 9a8 8 0 1 0 .4 5" }));
    }

    function apply(ctx) {
      const controller = createController(ctx);
      ctx.effect(() => {
        const style = document.createElement("style");
        style.dataset.plugin = "dsh-sidebar-quota";
        style.textContent = css;
        document.head.appendChild(style);
        const stop = controller.start();
        return () => {
          stop();
          style.remove();
        };
      }, "sidebar-quota: lifecycle");

      function SidebarQuotaWidget({ wide } = {}) {
        const state = React.useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
        const [details, setDetails] = React.useState(false);
        const now = Date.now();
        const codex = displayRows("Codex", state.codex);
        const agy = displayRows("AGY", state.agy);
        const rows = [...codex, ...agy];
        const sync = state.syncedAt === null ? "尚未同步" : "最近同步 " + new Date(state.syncedAt).toLocaleTimeString();
        const refresh = () => { void controller.refresh(true); };
        if (wide === false) {
          const summary = rows.map(row => rowTitle(row, now)).join("\n\n");
          return h("button", {
            type: "button", "data-sidebar-quota": "rail", "aria-busy": state.busy,
            title: summary + "\n\n" + sync + " · 点击刷新",
            "aria-label": "刷新额度。 " + summary, onClick: refresh
          }, meter(lowestRemaining(codex)), meter(lowestRemaining(agy)));
        }
        return h("section", { "data-sidebar-quota": "card", "aria-label": "订阅额度" },
          h("span", { className: "sq-head" }, "额度",
            h("button", {
              type: "button", className: "sq-refresh", title: "刷新额度 · " + sync,
              "aria-label": "刷新额度", "aria-busy": state.busy, onClick: refresh
            }, refreshIcon())),
          h("button", {
            type: "button", className: "sq-body", "aria-expanded": details,
            onClick: () => setDetails(show => !show)
          }, rows.map(row => renderRow(row, details, now))));
      }

      ctx.effect(() => {
        return ctx.slots.inject("sidebar.footer.action", () =>
          ctx.slots.register(
            { name: "sidebar.footer.action", id: "sidebar-quota", order: 10 },
            SidebarQuotaWidget
          )
        );
      }, "sidebar-quota: slot");
    }

    exports.__internals = { parseCodexUsage, parseAgyStatus, formatWindowLabel, formatCountdown, pickBarTone, createController };
    exports.name = name;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  }
});
