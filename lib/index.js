import { createQwenReader, createReader } from "./qwen.js";
import { createUsageReport } from "./usage.js";

export const name = "sidebar-quota";

export function apply(ctx) {
  ctx.inject(["connection", "sessionPersistence"], scope => {
    const usage = createReader("dsh-sidebar-quota/token-usage", createUsageReport(scope.sessionPersistence));
    scope.effect(() => usage.dispose, "sidebar-quota: usage reader lifetime");
    scope.connection.fetch.register(usage.route);
  });
  ctx.inject(["connection"], scope => {
    const qwen = createQwenReader();
    scope.effect(() => qwen.dispose, "sidebar-quota: Qwen reader lifetime");
    // Exact /api Fetch routes are carried by Desktop IPC and admit only owner Peers.
    scope.connection.fetch.register(qwen.route);
  });
}
