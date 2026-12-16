import { execFile } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";

export const QWEN_METHOD = "dsh-sidebar-quota/qwen-token-plan";
const CLI_PACKAGE = "@qianwenai/qianwen-cli";
const CLI_RELATIVE = "dist/bin/qianwen.js";
const CLI_ARGS = ["subscription", "tokenplan", "status", "--edition", "individual", "--format", "json"];
const runFile = promisify(execFile);
const result = (status, windows = []) => ({ status, windows });

function validPercent(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

function resetEpoch(value) {
  // Refuse date-only/local values; do not guess a time or time zone.
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function parseQwenPlan(data) {
  const plan = data?.individual;
  if (plan?.status === "not_subscribed") return result("not-subscribed");
  if (plan?.status !== "active") return result("unavailable");
  const windows = [];
  for (const period of ["weekly", "monthly"]) {
    const entries = Array.isArray(plan.tiers) ? plan.tiers.filter(t => t?.windowType === period) : [];
    if (entries.length > 1) continue; // Do not merge distinct allocations.
    const entry = entries[0];
    const summary = period === "monthly" ? plan.monthlyCredits : plan.weeklyCredits;
    const quota = entry ?? summary;
    if (!quota) continue;
    const percent = validPercent(quota.remainingPct) ? quota.remainingPct : validPercent(quota.usedPct) ? 100 - quota.usedPct : null;
    if (percent === null) continue;
    const resetsAt = resetEpoch(entry ? entry.resetAt : summary.resetTime);
    windows.push({ period, percent: Math.round(percent * 100) / 100, resetsAt });
  }
  return windows.length ? result("ready", windows) : result("unavailable");
}

function candidates(env, platform) {
  const path = Object.entries(env).find(([key]) => key.toUpperCase() === "PATH")?.[1] ?? "";
  const dirs = path.split(delimiter).map(dir => dir.replace(/^"(.*)"$/, "$1")).filter(isAbsolute);
  if (env.APPDATA && isAbsolute(env.APPDATA) && platform === "win32") dirs.push(join(env.APPDATA, "npm"));
  return [env.DSH_QIANWEN_CLI_PATH, ...dirs.flatMap(dir => platform === "win32"
    ? [join(dir, "node_modules", CLI_PACKAGE, CLI_RELATIVE)]
    : [join(dir, "qianwen"), join(dir, "..", "lib", "node_modules", CLI_PACKAGE, CLI_RELATIVE)])]
    .filter(path => typeof path === "string" && isAbsolute(path));
}

export async function findQwenCli(env = process.env, platform = process.platform) {
  let unsupported = false;
  for (const candidate of new Set(candidates(env, platform))) {
    try {
      const entry = await realpath(candidate);
      const root = dirname(dirname(dirname(entry)));
      if (entry !== join(root, CLI_RELATIVE) || !(await stat(entry)).isFile()) continue;
      const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
      if (manifest.name !== CLI_PACKAGE || manifest.bin?.qianwen !== CLI_RELATIVE) continue;
      const match = /^1\.(\d+)\.\d+$/.exec(manifest.version);
      if (match && Number(match[1]) >= 14) return { entry };
      unsupported = true;
    } catch {
      // Candidate is not an installed QianWen CLI package.
    }
  }
  return { status: unsupported ? "unsupported-cli" : "missing-cli" };
}

function cliEnvironment(env, electron) {
  // Do not pass DSH/GitHub/model-provider secrets or Node preload flags to this child.
  const allowed = /^(?:PATH|PATHEXT|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|USERNAME|USER|APPDATA|LOCALAPPDATA|SYSTEMROOT|WINDIR|SYSTEMDRIVE|TEMP|TMP|TMPDIR|XDG_(?:CONFIG_HOME|DATA_HOME|CACHE_HOME|RUNTIME_DIR)|DBUS_SESSION_BUS_ADDRESS|LANG|LC_[A-Z_]+|HTTPS?_PROXY|NO_PROXY)$/i;
  return { ...Object.fromEntries(Object.entries(env).filter(([key]) => allowed.test(key))),
    ...(electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}) };
}

const commands = {
  quota: CLI_ARGS,
  begin: ["auth", "login", "--init-only", "--format", "json"],
  complete: ["auth", "login", "--complete", "--timeout", "300", "--format", "json"],
};

// Internal only. The RPC handlers must project the result, never expose raw CLI data.
export async function runQwen(command, signal, {
  find = findQwenCli, run = runFile, execPath = process.execPath,
  env = process.env, electron = !!process.versions.electron,
} = {}) {
  try {
    if (!Object.hasOwn(commands, command)) return result("unavailable");
    const cli = await find(env);
    if (signal.aborted) return result("unavailable");
    if (!cli.entry) return result(cli.status);
    const { stdout } = await run(execPath, [cli.entry, ...commands[command]], {
      signal, windowsHide: true, timeout: command === "complete" ? 310_000 : 22_000, maxBuffer: 512 * 1024, encoding: "utf8",
      cwd: dirname(cli.entry), env: cliEnvironment(env, electron),
    });
    return { data: JSON.parse(stdout) };
  } catch (err) {
    if (err?.code === 2) {
      let code;
      try { code = JSON.parse(err.stderr || err.stdout).error?.code; } catch { /* older CLI */ }
      return result(code === "TOKEN_EXPIRED" ? "expired" : "signed-out");
    }
    return result(err?.killed && !signal.aborted ? "timeout" : err?.code === 3 ? "network" : "unavailable");
  }
}

export async function readQwen(signal, options) {
  const response = await runQwen("quota", signal, options);
  return response.status ? response : parseQwenPlan(response.data);
}

export function createQwenReader(read = readQwen) {
  return createReader(QWEN_METHOD, read);
}

// Shared owner-only, empty-payload RPC with coalescing and cancellation.
export function createReader(method, read, coalesce = true) {
  const lifetime = new AbortController();
  let pending;
  async function fetch(request) {
    if (request.method !== "POST" || request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      return new Response(null, { status: 415 });
    }
    let body;
    try {
      const text = await request.text();
      if (text.length > 512) return new Response(null, { status: 413 });
      body = JSON.parse(text);
    } catch {
      return new Response(null, { status: 400 });
    }
    if (body?.type !== "client-request" || body.method !== method ||
        typeof body.rpcId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.rpcId) ||
        !body.payload || Array.isArray(body.payload) || typeof body.payload !== "object" || Object.keys(body.payload).length) {
      return new Response(null, { status: 400 });
    }
    if (request.signal.aborted || lifetime.signal.aborted) return new Response(null, { status: 503 });
    const call = () => Promise.resolve().then(() => read(lifetime.signal)).catch(() => result("unavailable"));
    if (coalesce) pending ??= call().finally(() => { pending = undefined; });
    const value = await (coalesce ? pending : call());
    if (request.signal.aborted || lifetime.signal.aborted) return new Response(null, { status: 503 });
    return Response.json({ type: "server-response", rpcId: body.rpcId, result: { ok: true, value } },
      { headers: { "Cache-Control": "no-store" } });
  }
  return { route: { path: `/api/${method}`, methods: ["POST"], requestBody: "buffered", fetch }, dispose: () => lifetime.abort() };
}
