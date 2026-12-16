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

    const resetClock = new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    });

    function windowResetLabel(w, now) {
      if (!Number.isFinite(w.resetsAt)) return "重置时间未知";
      const stamp = resetClock.format(w.resetsAt);
      if (w.resetsAt > now) return stamp + " 重置";
      return stamp + (isResetting(w, now) ? " 待刷新" : " 已到重置时间");
    }

    function formatCountdown(resetsAt, now = Date.now()) {
      if (!Number.isFinite(resetsAt)) return "重置时间未知";
      if (resetsAt <= now) return "已到重置时间";
      if (resetsAt - now < 60000) return "不足1分钟";
      const minutes = Math.ceil((resetsAt - now) / 60000);
      const hours = Math.floor(minutes / 60);
      const days = Math.floor(hours / 24);
      if (days) return "还剩 " + days + "天" + (hours % 24 ? (hours % 24) + "小时" : "");
      if (hours) return "还剩 " + hours + "小时" + (minutes % 60 ? (minutes % 60) + "分" : "");
      return "还剩 " + minutes + "分钟";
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

    // Keep Platform's decimal strings exact, including sub-cent and exponent forms.
    function formatWalletAmount(wallet) {
      const symbol = wallet?.currency === "CNY" ? "¥" : wallet?.currency === "USD" ? "$" : null;
      if (!symbol || typeof wallet.balance !== "string") return null;
      const match = /^(-?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i.exec(wallet.balance);
      if (!match) return null;
      const integer = match[2] || "";
      const raw = integer + (match[3] || match[4] || "");
      const first = raw.search(/[1-9]/);
      if (first === -1) return symbol + "0.00";
      const digits = raw.slice(first);
      const negative = match[1] === "-";
      const point = integer.length - first + Number(match[5] || "0");
      if (point <= -2) return (negative ? "-" : "<") + symbol + "0.01";
      if (point > 512) return null;
      const count = point + 2;
      let cents = BigInt(digits.slice(0, count).padEnd(count, "0"));
      if (negative && (digits[count] || "0") >= "5") cents += 1n;
      const str = String(cents).padStart(3, "0");
      const whole = str.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      return (negative ? "-" : "") + symbol + whole + "." + str.slice(-2);
    }

    function parseDeepSeekBalance(result) {
      if (result?.ok !== true) return empty("余额读取失败");
      const balance = result.value;
      if (balance === null) return empty("账户状态已变化");
      if (balance?.status !== "ready" || !Array.isArray(balance.value) || !Array.isArray(balance.bonusWallets)) return empty("余额不可用");
      const wallets = [];
      for (const [kind, list] of [["充值余额", balance.value], ["赠送余额", balance.bonusWallets]]) {
        for (const wallet of list) {
          const amount = formatWalletAmount(wallet);
          if (amount === null) return empty("余额格式不受支持");
          if (kind === "赠送余额" && (wallet.balance.startsWith("-") || !/[1-9]/.test(wallet.balance.split(/e/i, 1)[0]))) continue;
          wallets.push({ kind, amount });
        }
      }
      return wallets.length ? { rows: [{ label: "DeepSeek 钱包", windows: [], wallets }] } : empty("暂无钱包余额");
    }

    const QWEN_CHANNEL = "/api";
    const QWEN_METHOD = "dsh-sidebar-quota/qwen-token-plan";
    const QWEN_LABEL = "Qwen Token Plan";
    const QWEN_MESSAGES = {
      "missing-cli": { zh: "未安装千问 CLI", en: "QianWen CLI not installed" },
      "unsupported-cli": { zh: "请更新千问 CLI", en: "Update QianWen CLI" },
      "signed-out": { zh: "未登录", en: "Signed out" },
      expired: { zh: "授权过期", en: "Expired" },
      network: { zh: "网络异常", en: "Network error" },
      "not-subscribed": { zh: "未订阅个人版", en: "No personal plan" },
      timeout: { zh: "读取超时", en: "Request timed out" },
      unavailable: { zh: "额度不可用", en: "Quota unavailable" }
    };

    function parseQwenQuota(response) {
      if (response?.ok !== true) {
        return response?.error?.code === "forbidden" ? { rows: [], status: "hidden" } : { rows: [], status: "unavailable" };
      }
      const value = response.value;
      if (value?.status !== "ready") {
        const status = Object.hasOwn(QWEN_MESSAGES, value?.status) ? value.status : "unavailable";
        const old = value?.previous;
        const previous = old && Number.isFinite(old.at) && ["expired", "network", "timeout", "unavailable"].includes(status)
          ? parseQwenQuota({ ok: true, value: { status: "ready", windows: old.windows } }).rows[0] : null;
        return { rows: [], status, canAuto: value?.canAuto === true, pending: value?.pending === true,
          previous: previous && { at: old.at, windows: previous.windows } };
      }
      const windows = [];
      for (const period of ["weekly", "monthly"]) {
        const entry = Array.isArray(value.windows) ? value.windows.find(w => w?.period === period) : undefined;
        if (!entry || !Number.isFinite(entry.percent) || entry.percent < 0 || entry.percent > 100) continue;
        windows.push({ period, percent: entry.percent, resetsAt: Number.isFinite(entry.resetsAt) ? validDate(entry.resetsAt) : null });
      }
      return windows.length ? { rows: [{ label: QWEN_LABEL, windows }], status: "ready" } : { rows: [], status: "unavailable" };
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
      let accountCtx = null;
      let qwenAbort = null;
      let usageAbort = null;
      let loginAbort, loginTimer;
      const prefKey = "dsh-sidebar-quota.qwen-login.v1";
      function preferences() {
        try {
          const saved = JSON.parse(window.localStorage.getItem(prefKey));
          return { auto: saved?.auto === true, open: saved?.open === true };
        } catch { return { auto: false, open: false }; }
      }
      let snapshot = {
        prefs: preferences(), login: { phase: "idle" },
        usage: null, usageLoading: false,
        qwen: { rows: [], status: "hidden" }, deepseek: empty("账户服务不可用"),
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

      function deepSeekIssue() {
        if (!accountCtx) return "账户服务不可用";
        const state = accountCtx.accountUi.getSnapshot();
        if (state?.failed) return "账户状态不可用";
        if (state?.view?.status === "signed-out") return "未登录";
        return state?.view?.status === "credential-stored" ? null : "等待账户状态";
      }

      async function readDeepSeek() {
        const issue = deepSeekIssue();
        if (issue) return empty(issue);
        const metadata = accountCtx.accountUi.clientMetadata(accountCtx.locale.getSnapshot().active);
        const result = await accountCtx.remote.account.getBalance(metadata);
        return parseDeepSeekBalance(result);
      }

      // Never retain a previous account's wallet after sign-out, reconnection or service removal.
      function accountChanged() {
        if (disposed) return;
        const job = requests.get("deepseek");
        if (job) job.invalidated = true;
        const issue = deepSeekIssue();
        publish({ deepseek: empty(issue || "等待读取") });
        if (!issue && listeners.size && document.visibilityState !== "hidden") void refreshSource("deepseek");
        else if (!issue) lastPoll = null;
      }

      function bindAccount(scope) {
        accountCtx = scope;
        scope.on("account-ui/change", (_state, reset) => { if (reset) accountChanged(); });
        scope.on("account-ui/refresh", () => {
          if (document.visibilityState !== "hidden" && listeners.size) return refreshSource("deepseek", true);
          lastPoll = null;
        });
        accountChanged();
        scope.effect(() => () => { accountCtx = null; accountChanged(); }, "sidebar-quota: account lifetime");
      }

      function stopLoginWatch() {
        clearTimeout(loginTimer);
        loginAbort?.abort();
        loginAbort = null;
      }
      function openPage(url) {
        try { window.open(url, "_blank", "noopener,noreferrer"); } catch { /* manual link stays visible */ }
      }
      async function login(action = "start") {
        if (disposed || !listeners.size || (loginAbort && action !== "cancel")) return;
        if (action === "auto" && (!snapshot.prefs.auto || !snapshot.qwen.canAuto || document.visibilityState === "hidden")) return;
        stopLoginWatch();
        const rpc = ctx.get("connection")?.rpc;
        const abort = loginAbort = new AbortController();
        const timer = setTimeout(() => abort.abort(), 25000);
        abort.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
        if (action === "start" || action === "auto") publish({ login: { phase: "starting" } });
        try {
          const response = await rpc.call(QWEN_CHANNEL, `dsh-sidebar-quota/qwen-login-${action}`, {}, abort.signal);
          if (disposed || loginAbort !== abort) return;
          const value = response?.ok && response.value;
          if (!value?.phase) throw new Error("login unavailable");
          const { phase, url, expiresAt } = value;
          if (phase === "waiting" && (!/^https:\/\/(?:[a-z0-9-]+\.)*(?:qianwenai\.com|qianwen\.com|tongyi\.aliyun\.com|account\.aliyun\.com)\//i.test(url) || !Number.isFinite(expiresAt))) throw new Error("invalid authorization");
          publish({ login: phase === "waiting" ? { phase, url, expiresAt } : { phase } });
          if (phase === "waiting" || phase === "starting") {
            if (phase === "waiting" && value.initiated && (action === "start" || (action === "auto" && snapshot.prefs.auto && snapshot.prefs.open && document.visibilityState !== "hidden"))) openPage(url);
            loginTimer = setTimeout(() => void login("check"), 2200);
          } else if (phase === "success" || phase === "idle") {
            if (document.visibilityState === "hidden" || !listeners.size) lastPoll = null;
            else void refreshSource("qwen", true, true);
          }
        } catch {
          if (loginAbort === abort) publish({ login: { phase: "failed" } });
        } finally {
          clearTimeout(timer);
          if (loginAbort === abort) loginAbort = null;
        }
      }
      function considerLogin(value) {
        if (value.status === "hidden" || value.status === "ready" || value.status === "not-subscribed") {
          stopLoginWatch();
          if (snapshot.login.phase !== "idle") publish({ login: { phase: "idle" } });
        } else if (snapshot.login.phase === "success") {
          publish({ login: { phase: ["network", "timeout", "unavailable"].includes(value.status) ? "refresh-failed" : "idle" } });
        } else if (!loginAbort && !["starting", "waiting"].includes(snapshot.login.phase)) {
          if (snapshot.login.phase === "refresh-failed") publish({ login: { phase: "idle" } });
          if (value.pending) void login("check");
          else if (value.status === "expired" && value.canAuto && snapshot.prefs.auto && snapshot.login.phase === "idle") void login("auto");
        }
      }
      function setPreference(key, checked) {
        const prefs = { ...snapshot.prefs, [key]: checked };
        let temporary = false;
        try { window.localStorage.setItem(prefKey, JSON.stringify(prefs)); } catch { temporary = true; }
        publish({ prefs, temporary });
      }
      function syncPreferences(event) {
        if (event.key === prefKey || event.key === null) publish({ prefs: preferences(), temporary: false });
      }

      async function readQwen() {
        const rpc = ctx.get("connection")?.rpc;
        if (!rpc || document.visibilityState === "hidden" || !listeners.size) return { rows: [], status: "hidden" };
        const abort = new AbortController();
        qwenAbort = abort;
        const timer = setTimeout(() => abort.abort(), 25_000);
        try {
          return parseQwenQuota(await rpc.call(QWEN_CHANNEL, QWEN_METHOD, {}, abort.signal));
        } catch (error) {
          const denied = error?.message === `transport failure for ${QWEN_CHANNEL}/${QWEN_METHOD}: HTTP 403`;
          return { rows: [], status: denied ? "hidden" : abort.signal.aborted ? "timeout" : "unavailable" };
        } finally {
          clearTimeout(timer);
          qwenAbort = null;
        }
      }

      async function refreshUsage() {
        if (disposed || usageAbort || !listeners.size || document.visibilityState === "hidden") return;
        const abort = usageAbort = new AbortController();
        const timer = setTimeout(() => abort.abort(), 90000);
        publish({ usageLoading: true });
        let usage = { status: "unavailable" };
        try {
          const rpc = ctx.get("connection")?.rpc;
          const response = await rpc?.call("/api", "dsh-sidebar-quota/token-usage", {}, abort.signal);
          if (response?.ok && response.value?.status === "ready" && Array.isArray(response.value.groups)) usage = response.value;
          if (["forbidden", "unauthorized"].includes(response?.error?.code)) usage = { status: "hidden" };
        } catch (error) {
          if (/HTTP 40[13]$/.test(error?.message)) usage = { status: "hidden" };
        } finally {
          clearTimeout(timer);
          if (usageAbort === abort) {
            usageAbort = null;
            if (usage.status === "unavailable" && snapshot.usage?.status === "ready") {
              usage = { ...snapshot.usage, stale: true };
            }
            publish({ usage, usageLoading: false });
          }
        }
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
                const value = await (source === "qwen" ? readQwen() : source === "deepseek" ? readDeepSeek() : source === "agy" ? readAgy(job.force) : readCodex(job));
                if (!disposed && !job.invalidated) {
                  publish({ [source]: value, syncedAt: value.rows.length ? Date.now() : snapshot.syncedAt });
                  if (source === "qwen") considerLogin(value);
                }
              } catch (err) {
                const message = err?.name === "AbortError" ? "请求超时" : String(err?.message || "读取失败");
                const previous = source === "agy" ? cachedAgy : null;
                if (!job.invalidated) publish({ [source]: previous?.rows.length ? { ...previous, message } : empty(source === "deepseek" ? "余额读取失败" : message) });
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
        void refreshUsage();
        if (manualRefresh) return manualRefresh;
        lastPoll = Date.now();
        const done = Promise.all(["deepseek", "codex", "agy", "qwen"].map(source => refreshSource(source, force)));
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
        const offReset = ctx.on("connection/reset", () => {
          usageAbort?.abort();
          usageAbort = null;
          publish({ usage: null, usageLoading: false });
          if (document.visibilityState === "hidden" || !listeners.size) lastPoll = null;
          else void refreshUsage();
          codexChanged();
          const job = requests.get("qwen");
          if (job) job.invalidated = true;
          qwenAbort?.abort();
          stopLoginWatch();
          publish({ qwen: { rows: [], status: "hidden" }, login: { phase: "idle" } });
          if (listeners.size && document.visibilityState !== "hidden") void refreshSource("qwen");
        });
        window.addEventListener("codex-subscription:usage-loaded", codexChanged);
        document.addEventListener("visibilitychange", updatePolling);
        window.addEventListener("storage", syncPreferences);
        return () => {
          disposed = true;
          window.removeEventListener("storage", syncPreferences);
          stopLoginWatch();
          usageAbort?.abort();
          qwenAbort?.abort();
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

      return { start, bindAccount, subscribe, getSnapshot: () => snapshot, refresh, refreshUsage,
        login, setPreference, refreshQwen: () => refreshSource("qwen", true) };
    }

    const css = `
      .sq-daily {
        --line: var(--dsw-alias-border-l3); --muted: var(--dsw-alias-label-secondary);
        --accent: var(--dsw-alias-chart-messages, currentColor);
        --hover: var(--dsw-alias-interactive-bg-hover);
        color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 1.45;
        font-variant-numeric: tabular-nums; container-type: inline-size; min-width: 0;
        display: grid; grid-template-columns: minmax(0,1fr); gap: 14px;
      }
      .sq-daily * { box-sizing: border-box; min-width: 0; }
      .sq-daily :is(button,input) { font: inherit; font-size: 12px; color: inherit; padding: 5px 9px; cursor: pointer; min-height: 29px; border-radius: 8px; border: 1px solid var(--line); background: transparent; }
      .sq-daily button:disabled { opacity: .45; cursor: default; }
      .sq-daily :is(button:hover,summary:hover) { background: var(--hover); }
      .sq-daily button[aria-pressed=true] { background: color-mix(in srgb, var(--accent) 15%, transparent); font-weight: 650; }
      .sq-daily :is(button,input,summary):focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
      .sq-daily .sq-between, .sq-daily .sq-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
      .sq-daily .sq-between { justify-content: space-between; gap: 9px; }
      .sq-daily .sq-box { border-radius: 15px; border: 1px solid var(--line); padding: 15px; }
      .sq-daily .sq-caption { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
      .sq-daily .sq-headline { font-size: 17px; font-weight: 650; }
      .sq-daily .sq-auth { display: grid; gap: 9px; padding: 12px 14px; }
      .sq-daily .sq-auth label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
      .sq-daily .sq-auth .sq-tools { gap: 8px 16px; }
      .sq-daily .sq-auth input { appearance: auto; width: 15px; height: 15px; min-height: 0; padding: 0; margin: 0; accent-color: var(--accent); flex: none; }
      .sq-daily .sq-auth a, [data-sidebar-quota] .sq-login a { text-decoration: underline; text-underline-offset: 3px; color: inherit; }
      [data-sidebar-quota] .sq-login .sq-row { flex-wrap: wrap; gap: 3px 7px; }
      [data-sidebar-quota] .sq-login button { font-weight: 600; padding: 3px; text-decoration: underline; text-underline-offset: 3px; }
      .sq-daily .sq-metrics { display: grid; grid-template-columns: 1.5fr 1fr 1fr; gap: 12px; margin: 16px 0; }
      .sq-daily .sq-value { display: block; font-size: clamp(16px, 4cqi, 22px); font-weight: 650; overflow-wrap: anywhere; }
      .sq-daily .sq-breakdown { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 9px; font-size: 13px; overflow-wrap: anywhere; }
      .sq-daily .sq-breakdown>span>span { display: block; margin-bottom: 3px; }
      .sq-daily .sq-chart { display: flex; gap: 3px; align-items: stretch; margin-top: 12px; }
      .sq-daily .sq-col { flex: 1 1 0; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; padding: 3px 0; border: 0; font-size: 11px; border-radius: 5px; gap: 4px; }
      .sq-daily .sq-column { display: flex; align-items: end; justify-content: center; width: 100%; height: 78px; }
      .sq-daily .sq-ink { display: block; width: 74%; max-width: 32px; background: var(--accent); opacity: .55; border-radius: 4px 4px 1px 1px; }
      .sq-daily .sq-col[aria-pressed=true] .sq-ink { opacity: 1; }
      .sq-daily .sq-dense { display: grid; grid-template-columns: repeat(15, minmax(0,1fr)); gap: 6px 2px; }
      .sq-daily .sq-dense .sq-column { height: 51px; }
      .sq-daily .sq-dense .sq-ink { width: 66%; }
      @container (max-width: 430px) { .sq-daily .sq-dense { grid-template-columns: repeat(10, minmax(0,1fr)); } }
      @container (max-width: 280px) { .sq-daily .sq-dense { grid-template-columns: repeat(6, minmax(0,1fr)); } }
      .sq-daily .sq-provider { padding-top: 12px; margin-top: 12px; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
      .sq-daily .sq-provider summary { display: flex; align-items: center; gap: 7px; cursor: pointer; list-style: none; padding: 8px 2px; border-radius: 6px; }
      .sq-daily .sq-provider summary::before { content: ''; width: 6px; height: 6px; flex: none; border: solid currentColor; border-width: 1.5px 1.5px 0 0; transform: rotate(45deg); margin: 0 4px 0 2px; }
      .sq-daily details[open] summary::before { transform: rotate(135deg); }
      .sq-daily .sq-provider summary span:first-child { flex: 1; }
      .sq-daily .sq-provider summary span:last-child { flex: none; }
      .sq-daily details .sq-breakdown { background: var(--hover); padding: 10px; border-radius: 9px; margin-bottom: 4px; }
      @container (max-width: 440px) {
        .sq-daily .sq-breakdown { grid-template-columns: repeat(2,minmax(0,1fr)); }
        .sq-daily .sq-metrics { grid-template-columns: 1fr 1fr; }
        .sq-daily .sq-metrics>span:first-child { grid-column: 1 / -1; }
        .sq-daily .sq-box { padding: 11px; }
        .sq-daily .sq-col { font-size: 10px; }
        .sq-daily .sq-provider summary { flex-wrap: wrap; }
        .sq-daily .sq-model-calls { display: none; }
      }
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
        width: 100%; margin-bottom: 6px; padding: 0 10px 8px;
        border: 1px solid color-mix(in srgb, var(--sq-text) 20%, transparent);
        border-radius: 11px; background: transparent;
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
        padding: 4px 0; margin-bottom: 6px; border-bottom: 1px solid var(--sq-line);
        color: var(--sq-text); font-size: 13px; font-weight: 650;
      }
      [data-sidebar-quota] .sq-heading { display: inline-flex; align-items: center; gap: 6px; }
      [data-sidebar-quota] .sq-actions { display: flex; align-items: center; gap: 4px; }
      [data-sidebar-quota] .sq-toggle { min-height: 25px; padding: 0 4px; color: var(--sq-secondary); font-size: 11px; }
      [data-sidebar-quota] .sq-refresh { display: grid; place-items: center; width: 25px; height: 25px; padding: 0; color: var(--sq-secondary); }
      [data-sidebar-quota] [aria-busy="true"] svg { animation: sq-quota-spin 1.4s linear infinite; }
      @keyframes sq-quota-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) { [data-sidebar-quota] [aria-busy="true"] svg { animation: none; } }
      [data-sidebar-quota] .sq-body { display: grid; grid-template-columns: minmax(0,1fr); gap: 6px; width: 100%; padding: 1px 0; text-align: start; background: transparent; max-height: 48vh; overflow-y: auto; scrollbar-width: thin; }
      [data-sidebar-quota] .sq-total { display: flex; align-items: center; gap: 5px; padding: 4px 1px; margin: -2px 0 5px; width: 100%; text-align: start; font-weight: 600; }
      [data-sidebar-quota] .sq-total strong { margin-inline-start: auto; font-size: 13px; overflow-wrap: anywhere; }
      [data-sidebar-quota] .sq-arrow { flex: none; width: 6px; height: 6px; margin: 0 4px 0 2px; border: solid currentColor; border-width: 1.5px 1.5px 0 0; transform: rotate(45deg); }
      [data-sidebar-quota] [aria-expanded=true] .sq-arrow { transform: rotate(135deg); }
      [data-sidebar-quota] .sq-history { display: grid; min-width: 0; gap: 6px; font-variant-numeric: tabular-nums; }
      [data-sidebar-quota] .sq-history .sq-row { min-width: 0; overflow-wrap: anywhere; }
      [data-sidebar-quota] .sq-history .sq-row > :last-child { white-space: nowrap; }
      [data-sidebar-quota] .sq-hint { font-size: 11px; color: var(--sq-secondary); line-height: 1.45; overflow-wrap: anywhere; }
      [data-sidebar-quota] .sq-model summary { list-style: none; cursor: pointer; padding: 4px 1px; border-radius: var(--sq-radius); }
      [data-sidebar-quota] .sq-model summary:hover { background: var(--sq-hover); }
      [data-sidebar-quota] .sq-model summary > :first-child { min-width: 0; display: flex; align-items: center; gap: 4px; }
      [data-sidebar-quota] .sq-model[open] .sq-arrow { transform: rotate(135deg); }
      [data-sidebar-quota] .sq-split { padding: 2px 2px 4px 15px; }
      [data-sidebar-quota] .sq-history .sq-group { min-width: 0; grid-template-columns: minmax(0,1fr); }
      @media (max-height: 720px) {
        [data-sidebar-quota] .sq-body { max-height: 36vh; overflow-y: auto; scrollbar-width: thin; }
      }
      [data-sidebar-quota] .sq-group {
        display: grid; gap: 3px; padding-top: 5px; border-top: 1px solid var(--sq-line);
      }
      [data-sidebar-quota] .sq-group:first-child { padding-top: 0; border-top: 0; }
      [data-sidebar-quota] .sq-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      [data-sidebar-quota] .sq-wallet { font-size: 12px; color: var(--sq-secondary); }
      [data-sidebar-quota] .sq-amount { min-width: 0; overflow-wrap: anywhere; text-align: end; color: var(--sq-text); font-weight: 650; font-variant-numeric: tabular-nums; }
      [data-sidebar-quota] .sq-label { flex: none; font-size: 13px; line-height: 1.25; font-weight: 650; color: var(--sq-text); }
      [data-sidebar-quota] .sq-values { display: grid; gap: 4px; width: 100%; }
      [data-sidebar-quota] .sq-window { display: grid; gap: 2px; width: 100%; }
      [data-sidebar-quota] .sq-window-head {
        display: grid; grid-template-columns: clamp(3ch, 22%, 8ch) minmax(0, 1fr) 4.8ch;
        column-gap: 6px; align-items: baseline; text-align: start;
        font: 11.5px/1.2 var(--ds-font-family-code, ui-monospace, monospace); font-variant-numeric: tabular-nums;
      }
      [data-sidebar-quota] [data-sq-provider="qwen"] .sq-window-head { grid-template-columns: clamp(3ch, 22%, 8ch) minmax(0, 1fr) 7ch; }
      [data-sidebar-quota] .sq-reset { min-width: 0; text-align: start; color: var(--sq-text); }
      [data-sidebar-quota] .sq-countdown { display: block; margin-top: 1px; color: var(--sq-secondary); font-size: 11px; line-height: 1.25; }
      [data-sidebar-quota] .sq-win-tag { color: var(--sq-secondary); font-weight: 500; }
      [data-sidebar-quota] .sq-win-pct { text-align: end; white-space: nowrap; color: var(--sq-text); font-size: 12.5px; font-weight: 700; }
      [data-sidebar-quota] .sq-note, [data-sidebar-quota] .sq-detail {
        font-size: 11px; color: var(--sq-caption);
      }
      [data-sidebar-quota] .sq-note { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      [data-sidebar-quota] .sq-detail { display: block; margin-top: 1px; overflow-wrap: anywhere; }
      [data-sidebar-quota] .sq-wallets { display: grid; gap: 2px; min-width: 0; }
      [data-sidebar-quota] [data-sq-summary] .sq-group {
        grid-template-columns: minmax(0, .85fr) minmax(0, 1.3fr);
        align-items: center; gap: 6px; padding-top: 4px;
      }
      [data-sidebar-quota] [data-sq-summary] .sq-group:first-child { padding-top: 0; }
      [data-sidebar-quota] [data-sq-summary] .sq-group.sq-login { grid-template-columns: minmax(0, 1fr); gap: 3px; }
      [data-sidebar-quota] .sq-login .sq-label { margin-inline-end: auto; }
      .sq-daily .sq-auth label:has(input:disabled) { opacity: .55; cursor: default; }
      [data-sidebar-quota] [data-sq-summary] .sq-label {
        flex: 0 1 auto; min-width: 0; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      [data-sidebar-quota] [data-sq-summary] .sq-values { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px 6px; }
      [data-sidebar-quota] [data-sq-summary] .sq-window { width: auto; min-width: 5ch; }
      [data-sidebar-quota] [data-sq-summary] .sq-window-head {
        display: flex; justify-content: flex-end; gap: 3px; white-space: nowrap; font-size: 11px;
      }
      [data-sidebar-quota] [data-sq-summary] .sq-win-pct { font-size: inherit; }
      [data-sidebar-quota] [data-sq-summary] .sq-bar { height: 2px; }
      [data-sidebar-quota] [data-sq-summary] .sq-note { text-align: end; }
      [data-sidebar-quota] .sq-bar { display: block; width: 100%; height: 3px; border-radius: 999px; overflow: hidden; background: color-mix(in srgb, var(--sq-text) 18%, transparent); }
      [data-sidebar-quota] .sq-fill { display: block; height: 100%; border-radius: inherit; transition: width 180ms ease; }
      [data-sidebar-quota] [data-tone="green"] { background: light-dark(#168d73, #57e4ad); }
      [data-sidebar-quota] [data-tone="amber"] { background: light-dark(#aa7415, #f4bd51); }
      [data-sidebar-quota] [data-tone="red"] { background: light-dark(#c74e59, #f57883); }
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
        return windowLabel(w) + " 剩余 " + w.percent + "% · " + resetText(w, now) + date;
      });
      for (const { kind, amount } of row.wallets || []) lines.push(kind + " " + amount);
      if (row.message) lines.push((row.windows.length ? "上次数据 · " : "") + row.message);
      return [row.label, ...lines].join("\n");
    }

    function windowLabel(w) {
      return w.period === "monthly" ? "1mo" : w.period === "weekly" ? "7d" : formatWindowLabel(w.seconds);
    }

    function renderRow(row, expanded, now) {
      const values = [];
      const details = [];
      for (const [i, w] of row.windows.entries()) {
        const label = windowLabel(w);
        values.push(h("span", { className: "sq-window", key: i },
          h("span", { className: "sq-window-head" },
            h("span", { className: "sq-win-tag" }, label),
            expanded && h("span", { className: "sq-reset" }, windowResetLabel(w, now),
              Number.isFinite(w.resetsAt) && w.resetsAt > now && h("span", { className: "sq-countdown" }, formatCountdown(w.resetsAt, now))),
            h("span", { className: "sq-win-pct" }, w.percent + "%")),
          meter(w.percent)));
        if (Number.isFinite(w.resetsAt)) details.push(label + " · " + new Date(w.resetsAt).toLocaleString());
      }
      if (row.message && values.length) details.push("上次数据 · " + row.message);
      return h("span", { key: row.label, className: "sq-group", "data-sq-provider": row.label === QWEN_LABEL ? "qwen" : undefined, title: rowTitle(row, now) },
        h("span", { className: "sq-row" },
          h("span", { className: "sq-label" }, !expanded && row.label === QWEN_LABEL ? "Qwen Plan" : row.label, row.message && values.length ? " *" : ""),
          expanded && !values.length && row.message && h("span", { className: "sq-note" }, row.message)),
        !expanded && !values.length && row.message && h("span", { className: "sq-note" }, row.message),
        row.wallets?.length > 0 && h("span", { className: "sq-wallets" }, row.wallets.map(({ kind, amount }, i) => expanded
          ? h("span", { className: "sq-row sq-wallet", key: i }, h("span", null, kind), h("span", { className: "sq-amount" }, amount))
          : h("span", { className: "sq-row sq-wallet", key: i },
            h("abbr", { title: kind, "aria-label": kind }, kind === "赠送余额" ? "赠" : "充"),
            h("span", { className: "sq-amount" }, amount)))),
        values.length > 0 && h("span", { className: "sq-values" }, values),
        expanded && details.length > 0 && h("span", { className: "sq-detail" }, details.join(" · ")));
    }

    function lowestRemaining(rows) {
      const values = rows.flatMap(row => row.windows.map(w => w.percent));
      return values.length ? Math.min(...values) : null;
    }

    function quotaIcon() {
      return h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
        strokeWidth: 1.65, strokeLinecap: "round", "aria-hidden": true },
        h("ellipse", { cx: 12, cy: 5.5, rx: 8, ry: 3 }),
        h("path", { d: "M4 5.5v6c0 4 16 4 16 0v-6M4 11.5v6c0 4 16 4 16 0v-6" }));
    }

    function refreshIcon() {
      return h("svg", {
        width: 13, height: 13, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
        strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true
      }, h("path", { d: "M20 4v5h-5 M19.2 9a8 8 0 1 0 .4 5" }));
    }

    // Date-only arithmetic: use UTC here so client DST never changes the host's calendar keys.
    function shiftDay(day, offset) {
      const date = new Date(day + "T00:00:00Z");
      date.setUTCDate(date.getUTCDate() + offset);
      return date.toISOString().slice(0, 10);
    }

    function dailyWindow(report, end, span) {
      const index = new Map(report.daily.map(day => [day.date, day]));
      return Array.from({ length: span }, (_, i) => {
        const date = shiftDay(end, i - span + 1);
        return index.get(date) ?? { date, calls: 0, total: 0, groups: [] };
      });
    }

    function apply(ctx) {
      const controller = createController(ctx);
      const locale = ctx.get("locale");
      ctx.inject(["accountUi", "remote", "remote.account", "locale"], scope => controller.bindAccount(scope));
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

      const text = (zh, en) => locale?.resolveText({ zh, en }) ?? zh;
      const number = n => n.toLocaleString("en-US");
      const arrow = () => h("span", { className: "sq-arrow", "aria-hidden": true });
      const providerNames = new Map([["openai-codex", "Codex"], ["deepseek-account", text("DeepSeek 账户", "DeepSeek account")],
        ["deepseek", "DeepSeek API"], ["antigravity", "Antigravity"], ["agy-link", "Antigravity"]]);

      function usageHistory(report) {
        if (!report) return h("div", { role: "status" }, text("正在汇总本机会话…", "Reading local sessions…"));
        if (report.status !== "ready") return h("div", { role: "status" }, text("未能读取本地记录，请点右上角刷新。", "Unable to read history. Select refresh to retry."));
        const date = time => new Date(time).toLocaleDateString(undefined, { year: "numeric", month: "2-digit", day: "2-digit" });
        const split = [["input", text("未缓存输入", "Uncached input")], ["output", text("输出", "Output")],
          ["read", text("缓存读取", "Cache read")], ["write", text("缓存写入", "Cache write")]];
        return h("div", { className: "sq-history" },
          h("div", { className: "sq-hint" },
            report.first != null && h("div", null, date(report.first), " – ", date(report.last)),
            text("同来源账号合计，含缓存，不等于订阅扣费。", "Includes cache across accounts. Not billing.")),
          report.skipped > 0 && h("strong", null, text(`${report.skipped} 个会话读取失败，合计不完整`, `${report.skipped} sessions unavailable; partial totals`)),
          report.missing > 0 && h("span", { className: "sq-hint" }, text(`${report.missing} 次请求未报告用量，已略过`, `${report.missing} attempts without usage omitted`)),
          !report.groups.length && h("span", null, text("本机暂无 Token 记录", "No local usage recorded")),
          report.groups.map(group => h("div", { className: "sq-group", key: group.provider },
            h("strong", { className: "sq-row" }, h("span", { title: group.provider }, providerNames.get(group.provider) || group.provider || text("未知来源", "Unknown provider")), h("span", null, number(group.total))),
            group.models.map(row => h("details", { className: "sq-model", key: row.model },
              h("summary", { className: "sq-row" }, h("span", null, arrow(), row.model || text("未知模型", "Unknown model")), h("span", null, number(row.total))),
              h("div", { className: "sq-split sq-hint" }, split.map(([key, label]) => h("div", { key, className: "sq-row" }, h("span", null, label), h("span", null, number(row[key]))))))))),
          h("div", { className: "sq-hint" }, text("仅统计本机 DSH 留存记录。点击模型查看输入、输出和缓存。", "Retained DSH history only. Select a model for details.")));
      }

      function breakdown(row) {
        const labels = [["input", text("未缓存输入", "Uncached input")], ["output", text("输出", "Output")],
          ["read", text("缓存读取", "Cache read")], ["write", text("缓存写入", "Cache write")]];
        return h("div", { className: "sq-breakdown" }, labels.map(([key, title]) =>
          h("span", { key }, h("span", { className: "sq-caption" }, title), number(row[key]))));
      }

      function qwenPanel({ qwen, prefs, login, temporary }, compact = false) {
        if (qwen.status === "hidden") return null;
        const canLogin = ["expired", "signed-out"].includes(qwen.status);
        const pending = ["starting", "waiting"].includes(login.phase);
        const waiting = login.phase === "waiting";
        const failed = ["timeout", "failed", "blocked-link", "init-failed", "network-error"].includes(login.phase);
        const summary = QWEN_MESSAGES[qwen.status];
        const info = {
          starting: text("正在申请授权…", "Starting…"), waiting: text("等待确认", "Pending"),
          failed: text("授权未完成", "Sign-in failed"), timeout: text("授权超时", "Timed out"),
          "blocked-link": text("授权链接被拦截", "Link blocked"),
          "init-failed": text("未获取授权链接", "No sign-in link"),
          "network-error": text("授权网络异常", "Network error"),
          "refresh-failed": text("已授权，额度刷新失败", "Signed in; quota refresh failed"),
          cancelled: text("已停止等待", "Stopped"), success: text("已授权，正在刷新…", "Signed in, refreshing…")
        }[login.phase] || (summary ? locale?.resolveText(summary) ?? summary.zh : text("已登录", "Signed in"));
        const btn = (title, onClick) => h("button", { type: "button", onClick }, title);
        const action = waiting ? h("a", { href: login.url, target: "_blank", rel: "noopener noreferrer", referrerPolicy: "no-referrer" },
          text("打开授权页", "Open sign-in")) : !pending && canLogin && login.phase !== "success"
          ? btn(failed ? text("重试", "Retry") : text("去授权", "Sign in"), () => controller.login()) : null;
        const old = qwen.previous;
        const cache = old && text("上次额度 · ", "Last quota · ") + old.windows.map(w => windowLabel(w) + " " + w.percent + "%").join(" / ") + " · " + new Date(old.at).toLocaleString();
        if (compact) return h("div", { className: "sq-group sq-login", key: QWEN_LABEL, "data-sq-provider": "qwen" },
          h("div", { className: "sq-row" }, h("span", { className: "sq-label" }, "Qwen Plan"), h("span", { className: "sq-hint", role: "status" }, info), action),
          cache && h("span", { className: "sq-hint" }, cache));
        const toggle = (key, title) => h("label", null, h("input", { type: "checkbox", checked: prefs[key], disabled: key === "open" && !prefs.auto,
          onChange: event => controller.setPreference(key, event.target.checked) }), title);
        return h("section", { className: "sq-box sq-auth", "aria-label": text("千问授权", "Qwen sign-in") },
          h("div", { className: "sq-between" }, h("div", { className: "sq-tools" }, h("strong", null, text("千问授权", "Qwen sign-in")), h("span", { role: "status" }, info)),
            h("div", { className: "sq-tools" }, action, pending ? btn(text("停止等待", "Stop waiting"), () => controller.login("cancel")) : btn(text("检查状态", "Check status"), controller.refreshQwen))),
          waiting && h("span", { className: "sq-caption" }, text("请在千问官网确认。若浏览器未打开，请点击「打开授权页」。等待至 ", "Confirm on QianWen. If no tab opened, select Open sign-in. Waiting until ") + new Date(login.expiresAt).toLocaleTimeString()),
          failed && h("span", { className: "sq-caption" }, login.phase === "blocked-link"
            ? text("无法确认授权链接的来源，未打开网页。请更新插件，或在终端运行 qianwen auth login 后检查状态。", "Link origin not verified. Update the plugin or run qianwen auth login and check status.")
            : text("请检查网络后重试，或在终端运行 qianwen auth login 后检查状态。", "Retry or run qianwen auth login, then check status.")),
          cache && h("span", { className: "sq-caption" }, cache),
          h("div", { className: "sq-tools" }, toggle("auto", text("过期时自动发起授权", "Start sign-in on expiry")), toggle("open", text("自动发起时打开浏览器", "Open browser on automatic sign-in"))),
          h("span", { className: "sq-caption" }, temporary ? text("浏览器无法保存设置，仅本页有效。", "Storage unavailable. Settings apply to this page only.") :
            text("下次检查时生效，可点「检查状态」立即检测。每次过期只自动发起一次，官网确认后自动刷新额度。", "Applies on the next check. Select Check status to check now. One automatic attempt per expiry; confirm on QianWen to refresh.")));
      }

      function DailySettings() {
        const state = React.useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
        const { usage: report, usageLoading } = state;
        const [selection, setSelection] = React.useState("");
        const [anchor, setAnchor] = React.useState("");
        const [span, setSpan] = React.useState(7);
        React.useEffect(() => { void controller.refreshUsage(); }, []);
        const button = (title, onClick, props = {}) => h("button", { type: "button", onClick, ...props }, title);
        const caption = value => h("span", { className: "sq-caption" }, value);
        const shell = (...children) => h("section", { className: "sq-daily", "aria-busy": usageLoading },
          qwenPanel(state),
          h("div", { className: "sq-between" }, h("strong", { className: "sq-headline" }, text("每日 Token 用量", "Daily token usage")),
            button(usageLoading ? text("刷新中…", "Refreshing…") : text("刷新", "Refresh"), controller.refreshUsage, { disabled: usageLoading })), ...children);
        if (report?.status === "hidden") return shell(caption(text("仅当前 DSH 实例所有者可查看。", "Only the DSH owner can view usage.")));
        if (!report?.today || !Array.isArray(report.daily)) return shell(h("div", { role: "status" },
          !report || usageLoading ? text("正在汇总本地记录…", "Reading local history…") : text("用量读取失败，请刷新重试。", "Could not read usage. Select Refresh to retry.")));

        const today = report.today;
        const selected = selection && selection < today ? selection : today;
        const target = anchor && anchor < today ? anchor : today;
        const end = selected > target || selected < shiftDay(target, 1 - span) ? selected : target;
        const days = dailyWindow(report, end, span);
        const day = report.daily.find(d => d.date === selected);
        const peak = Math.max(1, ...days.map(d => d.total));
        const partial = report.skipped || report.undated;
        const total = item => item.calls ? (partial || item.missing ? "≥ " : "") + number(item.total) : "—";
        const select = date => {
          if (!date || date > today || date < '1900-01-01') return;
          setSelection(date === today ? "" : date);
          if (date > end || date < days[0].date || date === today) setAnchor(date < shiftDay(today, 1-span) ? date : "");
        };
        const trend = h("div", { className: "sq-box" },
          h("div", { className: "sq-between" }, h("strong", null, text("每日趋势", "Daily trend")),
            h("div", { className: "sq-tools" }, [7, 30].map(n => button(text(n + " 天", n + " days"), () => {
              setSpan(n);
              setAnchor(selected < shiftDay(today, 1-n) ? selected : "");
            }, { key: n, "aria-pressed": span === n })))),
          h("div", { className: "sq-chart" + (span === 30 ? " sq-dense" : "") }, days.map(item => {
            const label = item.date + " · " + (item.calls ? total(item) + " Token" : text("无记录", "No data"));
            return button(h(React.Fragment, null,
              h("span", { className: "sq-column" }, h("span", { className: "sq-ink", style: {
                height: item.total ? Math.max(4, item.total / peak * 100) + "%" : "2px",
                background: item.total ? undefined : "var(--line)"
              } })), span === 7 ? item.date.slice(5).replace("-", "/") : item.date.slice(8)), () => select(item.date),
              { key: item.date, title: label, "aria-label": label, "aria-pressed": item.date === selected, className: "sq-col" });
          })),
          h("div", { className: "sq-between sq-caption" },
            h("span", null, days[0].date, " – ", end), h("span", null, text("点击柱形查看当天明细", "Select a bar for details"))));
        const nav = h("div", { className: "sq-between" },
          h("div", { className: "sq-tools" }, button("‹", () => select(shiftDay(selected, -1)), { "aria-label": text("前一天", "Previous day"), disabled: selected <= "1900-01-01" }),
            h("input", { type: "date", min: "1900-01-01", max: today, value: selected, "aria-label": text("选择日期", "Select date"), onChange: e => select(e.target.value) }),
            button("›", () => select(shiftDay(selected, 1)), { "aria-label": text("后一天", "Next day"), disabled: selected === today }),
            button(text("今天", "Today"), () => select(today), { disabled: selected === today })), caption(report.timeZone));
        const metric = (label, value) => h("span", null, caption(label), h("strong", { className: "sq-value" }, value));
        const inputs = day?.input + day?.read + day?.write;
        const details = h("div", { className: "sq-box" }, nav,
          day?.calls ? h(React.Fragment, null,
            h("div", { className: "sq-metrics", "aria-live": "polite" },
              metric(text("当日 Token", "Daily tokens"), total(day)), metric(text("请求次数", "Requests"), number(day.calls)),
              metric(text("缓存读取占比", "Cached input"), inputs ? (100 * day.read / inputs).toFixed(1) + "%" : "—")),
            breakdown(day)) : h("p", { role: "status" }, text("当天没有可统计的本机用量记录。", "No recorded usage for this day.")),
          !!day?.missing && h("p", { className: "sq-caption" }, text(`${day.missing} 次请求未报告用量，已略过。`, `${day.missing} attempts without usage omitted.`)),
          !!partial && h("p", { className: "sq-caption" }, text(`有 ${report.skipped} 个会话未读取、${report.undated} 次请求缺少日期，统计可能不完整。`, `${report.skipped} sessions unavailable, ${report.undated} undated attempts.`)));
        const models = day?.calls > 0 && h("div", { className: "sq-box", key: selected },
          h("div", { className: "sq-between" }, h("strong", null, text("来源与模型", "Providers and models")), caption(text("点击模型展开明细", "Select a model for details"))),
          day.groups.map(group => h("div", { key: group.provider, className: "sq-provider" },
            h("strong", { className: "sq-between" }, h("span", { title: group.provider }, providerNames.get(group.provider) || group.provider || text("未知来源", "Unknown provider")), h("span", null, number(group.total))),
            group.models.map(row => h("details", { key: row.model },
              h("summary", null, h("span", null, row.model || text("未知模型", "Unknown model")),
                h("span", { className: "sq-model-calls sq-caption" }, text(number(row.calls) + " 次请求", number(row.calls) + " requests")),
                h("span", null, number(row.total))), breakdown(row))))));
        return shell(report.stale && h("div", { role: "status" }, text("刷新失败，当前显示上次数据。", "Refresh failed. Showing previous data.")),
          trend, details, models, caption(text("按 DSH 主机本地日期统计，合并同来源账号。Token 含缓存，不等于订阅扣费。缓存读取占比 = 缓存读取 ÷ 全部输入。", "Host calendar days, combined accounts. Includes cache, not billing. Cached input = cache reads / all input.")));
      }

      function SidebarQuotaWidget({ wide } = {}) {
        const state = React.useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
        const [details, setDetails] = React.useState(false);
        const [history, setHistory] = React.useState(false);
        const canRead = state.usage?.status !== "hidden";
        const showHistory = canRead && history;
        const detailsId = React.useId();
        const [, tick] = React.useReducer(n => n + 1, 0);
        React.useEffect(() => {
          let timer;
          function scheduleClock() {
            clearTimeout(timer);
            if (document.visibilityState === "hidden") return;
            tick();
            timer = setTimeout(scheduleClock, 60000 - Date.now() % 60000);
          }
          scheduleClock();
          document.addEventListener("visibilitychange", scheduleClock);
          return () => {
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", scheduleClock);
          };
        }, []);
        const now = Date.now();
        const codex = displayRows("Codex", state.codex);
        const agy = displayRows("AGY", state.agy);
        const copy = QWEN_MESSAGES[state.qwen.status];
        const qwen = state.qwen.rows.length ? state.qwen.rows : copy
          ? [{ label: QWEN_LABEL, windows: [], message: locale?.resolveText(copy) ?? copy.zh }]
          : [];
        const rows = [...codex, ...agy, ...qwen, ...displayRows("DeepSeek 钱包", state.deepseek)];
        const sync = state.syncedAt === null ? "尚未同步" : "最近同步 " + new Date(state.syncedAt).toLocaleTimeString();
        const refresh = () => { void controller.refresh(true); };
        if (wide === false) {
          const summary = rows.map(row => rowTitle(row, now)).join("\n\n");
          return h("button", {
            type: "button", "data-sidebar-quota": "rail", "aria-busy": state.busy,
            title: summary + "\n\n" + sync + " · 点击刷新",
            "aria-label": "刷新额度。 " + summary, onClick: refresh
          }, meter(lowestRemaining(codex)), meter(lowestRemaining(agy)), state.qwen.rows.length > 0 && meter(lowestRemaining(qwen)));
        }
        const toggle = () => setDetails(show => !show);
        const toggleCopy = details ? { zh: "收起", en: "Collapse" } : { zh: "详情", en: "Details" };
        const toggleHistory = () => {
          if (!showHistory) void controller.refreshUsage();
          setHistory(!showHistory);
        };
        const report = state.usage;
        const partial = report?.skipped || report?.missing;
        const total = report?.status === "ready" && report.calls ? (partial ? "≥ " : "") + number(report.total)
          : state.usageLoading || !report ? text("统计中…", "Loading…")
          : report.status !== "ready" ? text("读取失败", "Unavailable")
          : partial ? text("数据不完整", "Incomplete") : text("暂无记录", "No data");
        const refreshLabel = showHistory ? text("刷新本地用量", "Refresh local usage") : "刷新额度 · " + sync;
        return h("section", { "data-sidebar-quota": "card", "aria-label": text("订阅额度与用量", "Quota and usage") },
          h("span", { className: "sq-head" }, h("span", { className: "sq-heading" }, quotaIcon(), showHistory ? text("用量明细", "Usage") : "剩余额度"),
            h("span", { className: "sq-actions" },
              h("button", { type: "button", className: "sq-toggle", "aria-controls": detailsId, "aria-expanded": showHistory ? undefined : details, onClick: showHistory ? toggleHistory : toggle },
                showHistory ? text("返回额度", "Back") : locale?.resolveText(toggleCopy) ?? toggleCopy.zh),
              h("button", {
                type: "button", className: "sq-refresh", title: refreshLabel,
                "aria-label": refreshLabel, "aria-busy": showHistory ? state.usageLoading : state.busy, onClick: showHistory ? controller.refreshUsage : refresh
              }, refreshIcon()))),
          canRead && h("button", { type: "button", className: "sq-total", onClick: toggleHistory, "aria-controls": detailsId, "aria-expanded": showHistory,
            title: text("本机 DSH 历史用量（含缓存），按来源和模型查看", "Local DSH usage including cache by provider and model") },
            report?.stale ? text("上次累计 Token", "Last total") : text("本机累计 Token", "Local tokens"), h("strong", null, total), arrow()),
          h("div", { id: detailsId, key: showHistory ? "usage" : "quota", className: "sq-body", "data-sq-summary": details || showHistory ? undefined : "" },
            showHistory ? usageHistory(state.usageLoading && report?.status !== "ready" ? null : report) : rows.map(row =>
              row.label === QWEN_LABEL && !row.windows.length ? qwenPanel(state, true) : renderRow(row, details, now))));
      }

      ctx.effect(() => {
        return ctx.slots.inject("sidebar.footer.action", () =>
          ctx.slots.register(
            { name: "sidebar.footer.action", id: "sidebar-quota", order: 10 },
            SidebarQuotaWidget
          )
        );
      }, "sidebar-quota: slot");
      const sectionId = "dsh-sidebar-quota";
      ctx.effect(() => ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section", id: sectionId, order: 75,
        label: () => text("侧栏订阅额度", "Sidebar quota")
      }, DailySettings)), "sidebar-quota: daily settings");
      ctx.effect(() => ctx.slots.inject("settings.section.icon", () => ctx.slots.register({
        name: "settings.section.icon", id: sectionId
      }, ({ size = 16 }) => h("svg", { viewBox: "0 0 24 24", width: size, height: size, fill: "none",
        stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", "aria-hidden": true },
        h("path", { d: "M3 20h18M6 16v-5M12 16V4M18 16V8" })))), "sidebar-quota: settings icon");
    }

    exports.__internals = { parseDeepSeekBalance, parseCodexUsage, parseAgyStatus, formatWindowLabel, formatCountdown, windowResetLabel, pickBarTone, createController };
    exports.name = name;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  }
});
