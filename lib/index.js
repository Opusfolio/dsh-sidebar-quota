import { createQwenReader, createReader } from "./qwen.js";
import { createUsageReport } from "./usage.js";
import { createQwenSession } from "./qwen-auth.js";

export const name = "sidebar-quota";

export function apply(ctx) {
  ctx.inject(["connection", "sessionPersistence"], scope => {
    const usage = createReader("dsh-sidebar-quota/token-usage", createUsageReport(scope.sessionPersistence));
    scope.effect(() => usage.dispose, "sidebar-quota: usage reader lifetime");
    scope.connection.fetch.register(usage.route);
  });
  ctx.inject(["connection"], scope => {
    const session = createQwenSession();
    scope.effect(() => session.dispose, "sidebar-quota: Qwen login lifetime");
    // Only the owner UI may initiate device authorization. No agent tool or arbitrary CLI arguments.
    for (const [action, operation] of Object.entries({ start: () => session.start(false),
      auto: () => session.start(true), check: session.check, cancel: session.cancel })) {
      const reader = createReader(`dsh-sidebar-quota/qwen-login-${action}`, operation, false);
      scope.effect(() => reader.dispose, `sidebar-quota: Qwen login ${action}`);
      scope.connection.fetch.register(reader.route);
    }
    const qwen = createQwenReader(session.quota);
    scope.effect(() => qwen.dispose, "sidebar-quota: Qwen reader lifetime");
    scope.connection.fetch.register(qwen.route);
  });
}
