// @ts-check
import { plan } from "agentkernel-scheduler/coordination";

/** @typedef {import("@getpaseo/plugin/server").AgentToolContext} ToolContext */

/**
 * The host claims this action atomically, checks its guard, authorizes the
 * target and saves a Paseo message ID before calling this function once.
 * @param {ToolContext["paseo"]} paseo
 * @param {import("agentkernel-scheduler/coordination").Action} action
 * @param {{ text: string, messageId: string }} approved
 * @returns {Promise<{ kind: "receipt", action: string, evidence: "unknown" } | undefined>}
 */
export async function queueStart(paseo, action, approved) {
  const { intent } = action;
  if (action.state !== "inflight" || intent.kind !== "start" || intent.messageIds.length) {
    throw new Error("Expected a claimed start without attached messages");
  }
  if (!approved.messageId || !approved.text) throw new Error("Missing approved dispatch");
  const envelope = JSON.stringify({
    task: intent.task, attempt: intent.attempt, instruction: approved.text, reportTool: "ak_report",
  });
  try {
    await paseo.agents.ref(intent.target).send(envelope, {
      activeTurnBehavior: "queue", messageId: approved.messageId,
    });
  } catch {
    // The host records this evidence and reconciles before considering any retry.
    return { kind: "receipt", action: action.id, evidence: "unknown" };
  }
  // Paseo's public send() resolves to void. No plan event or grant release.
  return undefined;
}

/**
 * Called inside the host's authorized transaction. The agent cannot choose
 * the scope, sender, task, event ID or owner in its tool input.
 * @param {import("agentkernel-scheduler/coordination").Snapshot} snapshot
 * @param {import("agentkernel-scheduler/coordination").Context} context
 * @param {Pick<ToolContext, "agent">} caller
 * @param {{ attempt: string, result: string, outcome: "succeeded" | "failed" }} report
 * @param {string} eventId
 */
export function previewReport(snapshot, context, caller, report, eventId) {
  const { attempt, result, outcome } = report;
  const task = snapshot.tasks.find(t => t.current === attempt);
  if (!attempt || !task || task.target !== caller.agent.id || snapshot.pending.some(
    a => a.state === "ready" && a.intent.kind === "start" && a.intent.attempt === attempt,
  )) {
    throw new Error("Report does not match this agent's current attempt");
  }
  return plan(snapshot, {
    schema: 1, scope: snapshot.scope, id: eventId, actor: caller.agent.id,
    fact: { kind: "report", attempt, result, outcome },
  }, context);
}
