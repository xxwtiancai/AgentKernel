import { defineAgentTool, type PluginHookAgent, type PluginServerContext,
  type PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import type { Context, Decision, Snapshot } from "agentkernel-scheduler/coordination";
import { z } from "zod";
import { previewReport } from "./adapter.mjs";

const input = z.strictObject({
  attempt: z.string().min(1),
  result: z.string().min(1).describe("Immutable result reference issued by this host"),
  outcome: z.enum(["succeeded", "failed"]),
});

// Authorize the attempt and result reference, check for duplicates, then
// call decide with a fresh projection and commit its decision atomically.
type RecordReport = (
  agent: PluginHookAgent,
  report: z.infer<typeof input>,
  decide: (snapshot: Snapshot, context: Context, eventId: string) => Decision,
) => Promise<void>;

export function attachReports(
  server: Pick<PluginServerContext, "addHook">,
  enabled: (session: PluginSessionOpenRequest) => boolean,
  recordReport: RecordReport,
) {
  const tool = defineAgentTool({
    name: "ak_report",
    description: "Report the result of one AgentKernel attempt using its exact attempt ID.",
    input,
    async execute(report, caller) {
      try {
        await recordReport(caller.agent, report, (snapshot, context, eventId) =>
          previewReport(snapshot, context, caller, report, eventId));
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
