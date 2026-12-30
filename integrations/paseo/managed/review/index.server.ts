import { defineRpc } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { openChannel } from "./server/review/channel.mjs";

const command = defineRpc({
  name: "review.control",
  permissions: "workspace.write",
  input: z.discriminatedUnion("op", [
    z.object({ op: z.literal("dispatch"), action: z.string().min(1) }).strict(),
    z.object({ op: z.literal("collect"), message: z.string().regex(/^ak2-[a-f0-9]{64}$/) }).strict(),
  ]),
  output: z.object({ message: z.string(), status: z.string() }),
});

export default async function contribute(server: PluginServerContext) {
  const channel = openChannel(server.dataDir, "review");
  server.handle(command, async (input, ctx) => {
    if (!ctx.origin.sessionId || ctx.account.service || !ctx.account.permissions.includes("workspace.write")) {
      throw new Error("Live reviewer required");
    }
    const owner = ctx.account.id;
    if (input.op === "collect") {
      return { message: input.message, status: channel.collect(input.message, owner) };
    }
    const { recipientId, messageId, text } = channel.submission(input.action, owner);
    await ctx.paseo.agents.ref(recipientId).send(text, { activeTurnBehavior: "queue", messageId });
    return { message: messageId, status: "submitted" };
  });
  return () => channel.close();
}
