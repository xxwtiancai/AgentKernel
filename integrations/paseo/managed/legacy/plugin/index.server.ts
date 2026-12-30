import { defineRpc } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";

const control = defineRpc({
  name: "schedule.control",
  input: z.discriminatedUnion("op", [
    z.object({ op: z.literal("inspect") }).strict(),
    z.object({ op: z.literal("pause"), id: z.string().min(1) }).strict(),
  ]),
  output: z.object({
    service: z.boolean(), account: z.boolean(), origin: z.boolean(), host: z.boolean(), dataDir: z.boolean(),
  }),
});

export default function contribute(server: PluginServerContext) {
  server.handle(control, (input, context) => {
    const fields = {
      service: !!context.paseo,
      account: "account" in context,
      origin: "origin" in context,
      host: "host" in server,
      dataDir: "dataDir" in server,
    };
    if (input.op === "inspect") return fields;
    if (!fields.account || !fields.origin || !fields.host || !fields.dataDir) {
      throw new Error("Missing trusted caller or storage");
    }
    throw new Error("Use the version-matched account adapter");
  });
  return () => {};
}
