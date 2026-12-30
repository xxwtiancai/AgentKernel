import { createHash, randomUUID } from "node:crypto";
import { defineRpc, defineSettings } from "@getpaseo/plugin";
import type { PluginServerContext, PluginHandlerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { openChannel } from "./server/review/channel.mjs";

const command = defineRpc({
  name: "review.control",
  permissions: "workspace.write",
  input: z.discriminatedUnion("op", [
    z.object({ op: z.literal("handoff"), task: z.string().min(1), epoch: z.number().int().nonnegative() }).strict(),
    z.object({ op: z.literal("stop"), task: z.string().min(1), epoch: z.number().int().nonnegative() }).strict(),
    z.object({ op: z.literal("answer"), question: z.string().min(1), body: z.string().min(1) }).strict(),
    z.object({ op: z.literal("dispatch"), action: z.string().min(1) }).strict(),
    z.object({ op: z.literal("collect"), message: z.string().regex(/^ak2-[a-f0-9]{64}$/) }).strict(),
  ]),
  output: z.object({ message: z.string(), status: z.string() }),
});

const preflight = defineRpc({
  name: "review.verify",
  permissions: "workspace.write",
  input: z.object({ message: z.string(), target: z.string(), body: z.string() }).strict(),
  output: z.object({ scope: z.string(), message: z.string() }),
});

const installation = defineRpc({
  name: "review.scope",
  permissions: "daemon.manage",
  input: z.object({}).strict(),
  output: z.object({ scope: z.string() }),
});

const inbox = defineRpc({
  name: "review.next",
  permissions: "workspace.write",
  input: z.object({}).strict(),
  output: z.object({ item: z.object({ id: z.string(), task: z.string(), body: z.string() }).nullable() }),
});

const acknowledge = defineRpc({
  name: "review.ack",
  permissions: "workspace.write",
  input: z.object({ id: z.string().regex(/^ak2-[0-9a-f]{64}$/) }).strict(),
  output: z.object({ status: z.string() }),
});

export default async function contribute(server: PluginServerContext) {
  let issued: string | undefined;
  const settings = server.registerSettings(defineSettings({
    id: "installation", scope: "host", version: 1,
    schema: z.object({
      id: z.string().uuid().default(() => issued ?? randomUUID()).refine(id => !issued || id === issued),
    }).strict(),
  }));
  const initial = await settings.read();
  if (initial.status !== "ready") throw new Error("Invalid installation");
  issued = initial.values.id;
  const scope = createHash("sha256").update(JSON.stringify([server.host.id, issued])).digest("hex");
  const channel = openChannel(server.dataDir, scope);
  async function active() {
    const current = await settings.read();
    if (current.status !== "ready" || current.revision === "missing" || current.values.id !== issued) {
      throw new Error("Inactive installation");
    }
  }
  server.handle(installation, async () => {
    await active();
    return { scope };
  });
  async function reviewer(ctx: PluginHandlerContext) {
    await active();
    if (!ctx.origin.sessionId || ctx.account.service || ctx.origin.agentId ||
        !ctx.account.permissions.includes("workspace.write")) throw new Error("Live reviewer required");
    return ctx.account.id;
  }
  server.handle(inbox, async (_, ctx) => ({ item: channel.next(await reviewer(ctx)) }));
  server.handle(acknowledge, async (input, ctx) => ({ status: channel.ack(await reviewer(ctx), input.id) }));
  server.handle(preflight, async (input, ctx) => {
    channel.verify(input.message, await reviewer(ctx), input.target, input.body);
    return { scope, message: input.message };
  });
  server.handle(command, async (input, ctx) => {
    const owner = await reviewer(ctx);
    if (input.op === "collect") {
      return { message: input.message, status: channel.collect(input.message, owner) };
    }
    if (input.op !== "dispatch") {
      return { message: input.op === "answer" ? input.question : input.task, status: channel.control(owner, input) };
    }
    const { recipientId, messageId, text } = channel.submission(input.action, owner);
    await ctx.paseo.agents.ref(recipientId).send(text, { activeTurnBehavior: "queue", messageId });
    return { message: messageId, status: "submitted" };
  });
  return () => channel.close();
}
