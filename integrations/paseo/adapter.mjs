// @ts-check

/** @typedef {import("@getpaseo/plugin/server").AgentToolContext} ToolContext */

/**
 * The host claims this action atomically, checks its guard, authorizes the
 * target and saves a Paseo message ID before calling this function once.
 * @param {ToolContext["paseo"]} paseo
 * @param {import("agentkernel-scheduler/coordination").Action} action
 * @param {{ text: string, messageId: string, attached?: readonly string[] }} approved
 * @returns {Promise<{ kind: "receipt", action: string, evidence: "unknown" } | undefined>}
 */
export async function queueTurn(paseo, action, approved) {
  const { intent } = action;
  if (action.state !== "inflight" || (intent.kind !== "start" && intent.kind !== "resume")) {
    throw new Error("Expected a claimed turn");
  }
  // The host must resolve and authorize exactly this turn's inputs.
  const attached = approved.attached ?? [];
  if (intent.messageIds.length !== attached.length || intent.messageIds.some((id, i) => id !== attached[i])) {
    throw new Error("The approved inputs do not match this turn");
  }
  if (!approved.messageId || !approved.text) throw new Error("Missing approved dispatch");
  const envelope = JSON.stringify({
    task: intent.task, attempt: intent.attempt, grant: intent.grant,
    instruction: approved.text, reportTool: "ak_report",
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
 * The host supplies the authenticated caller and an authorized projection.
 * A delayed answer to the PREVIOUS turn of this same attempt is not current.
 * @param {import("agentkernel-scheduler/coordination").Snapshot} snapshot
 * @param {Pick<ToolContext, "agent">} caller
 * @param {{ attempt: string, grant: string, result: string, outcome: "succeeded" | "failed" }} report
 * @returns {import("agentkernel-scheduler/coordination").Event}
 */
export function reportEvent(snapshot, caller, report) {
  const { attempt, grant, result, outcome } = report;
  const task = snapshot.tasks.find(t => t.current === attempt);
  const execution = snapshot.attempts.find(a => a.id === attempt);
  if (!attempt || !grant || !task || task.target !== caller.agent.id || !execution ||
      execution.stopRequested || execution.phase === "parked" ||
      (execution.turnGrant ?? execution.grant) !== grant ||
      (execution.phase === "ended" && (task.result !== result || task.status !== outcome)) ||
      snapshot.pending.some(a => a.state === "ready" &&
        (a.intent.kind === "start" || a.intent.kind === "resume") && a.intent.attempt === attempt)) {
    throw new Error("Report does not match this agent's claimed turn");
  }
  return {
    schema: 1, scope: snapshot.scope, id: JSON.stringify(["report", attempt, grant]), actor: caller.agent.id,
    fact: { kind: "report", attempt, grant, result, outcome },
  };
}
