import { createQwenReader } from "./qwen.js";

export const name = "sidebar-quota";

export function apply(ctx) {
  ctx.inject(["connection"], scope => {
    const qwen = createQwenReader();
    scope.effect(() => qwen.dispose, "sidebar-quota: Qwen reader lifetime");
    // Exact /api Fetch routes are carried by Desktop IPC and admit only owner Peers.
    scope.connection.fetch.register(qwen.route);
  });
}
