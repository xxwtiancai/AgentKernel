import { defineRpc } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { createTeam } from "agentkernel-scheduler/coordination";

export default function contribute(server: PluginServerContext) {
  server.handle(defineRpc({
    name: "coordination.probe",
    input: z.object({ nonce: z.string().max(64) }),
    output: z.object({ result: z.string() }),
  }), async ({ nonce }) => {
    const team = createTeam({
      concurrency: 1,
      agents: {
        lead: ({ answers }) => answers.review === undefined
          ? { kind: "ask", to: "review", questionId: "review", text: nonce }
          : { kind: "done", text: answers.review },
        review: ({ input }) => ({ kind: "done", text: "received-" + input }),
      },
    });
    const task = await team.delegate({ to: "lead", input: nonce });
    return { result: await task.result() };
  });
  return () => {};
}
