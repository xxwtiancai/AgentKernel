import { defineRpc } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";

const alert = defineRpc({
  name: "announce",
  permissions: "workspace.write",
  input: z.object({ key: z.string().regex(/^[a-z0-9-]{1,48}$/) }).strict(),
  output: z.unknown(),
});

export default function contribute(server: PluginServerContext) {
  server.handle(alert, async ({ key }, ctx) => {
    if (!ctx.origin.sessionId || ctx.account.service || !ctx.account.permissions.includes("workspace.read")) {
      throw new Error("A workspace operator is required");
    }
    return server.notifications.send({
      key: JSON.stringify([ctx.account.id, key]), title: "Build update", body: "Review the build summary.",
      open: { type: "agent", agentId: "build-helper" },
    });
  });
  return () => undefined;
}
