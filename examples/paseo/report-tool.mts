import { defineAgentTool, type PluginHookAgent, type PluginServerContext,
  type PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import type { Event, Snapshot } from "agentkernel-scheduler/coordination";
import { z } from "zod";
import { reportEvent } from "./adapter.mjs";

const input = z.strictObject({
  attempt: z.string().min(1),
  grant: z.string().min(1),
  result: z.string().min(1).describe("Immutable result reference issued by this host"),
  outcome: z.enum(["succeeded", "failed"]),
});

// Authorize the attempt and result reference, check for duplicates, then
// build the event from a fresh projection and commit the decision atomically.
type RecordReport = (
  agent: PluginHookAgent,
  report: z.infer<typeof input>,
  build: (snapshot: Snapshot) => Event,
) => Promise<void>;

export function attachReports(
  server: Pick<PluginServerContext, "addHook">,
  enabled: (session: PluginSessionOpenRequest) => boolean,
  recordReport: RecordReport,
) {
  const tool = defineAgentTool({
    name: "ak_report",
    description: "Report the result of one AgentKernel attempt with its exact attempt and grant IDs.",
    input,
    async execute(report, caller) {
      try {
        await recordReport(caller.agent, report, snapshot => reportEvent(snapshot, caller, report));
        return { text: "Report recorded." };
      } catch {
        return { isError: true, text: "Report unconfirmed. Check with the host before resending." };
      }
    },
  });
  return server.addHook("agent.open.before", async ({ request }) => {
    if (request.purpose !== "interactive" || !request.capabilities.tools ||
        request.capabilities.disabledTools.includes(tool.name) ||
        request.tools.some(t => t.name === tool.name) || !enabled(request)) return;
    return { ...request, tools: [...request.tools, tool] };
  });
}
