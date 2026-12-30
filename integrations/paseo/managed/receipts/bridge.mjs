import { createHash } from "node:crypto";

export function nativeId(actionId) {
  return "ak2-" + createHash("sha256").update(actionId).digest("hex");
}

// Bind only single-message, plain-text starts. The host owns the queue and
// authenticates the account. Neither the prompt nor a provider-supplied ID grants execution.
export function bindReceipts(work, facts) {
  function lookup(id) {
    const { graph, endpoints } = work.read();
    const action = graph.pending.find(a => a.intent.kind === "start" && nativeId(a.id) === id);
    if (!action) return;
    const task = graph.tasks.find(t => t.id === action.intent.task);
    if (!task || task.current !== action.intent.attempt || action.intent.messageIds.length) return;
    const endpoint = endpoints.find(e => e.action === action.id);
    if (!endpoint) return;
    return { action, task, scope: graph.scope, instance: endpoint.instance };
  }

  function record(binding, evidence) {
    const { action, scope } = binding;
    const result = work.apply({
      schema: 2, scope, actor: "@host", id: JSON.stringify([action.id, evidence]),
      fact: { kind: "receipt", action: action.id, evidence },
    }, facts());
    if (result.outcome !== "applied" && result.outcome !== "duplicate") {
      throw new Error("Paseo delivery evidence needs review");
    }
  }

  return {
    submission(actionId) {
      const messageId = nativeId(actionId);
      const bound = lookup(messageId);
      if (!bound || bound.action.id !== actionId || bound.action.state !== "ready" ||
          bound.task.input.trim() !== bound.task.input || !bound.task.input) return;
      const { id: task, epoch, target: recipientId, owner, input: text } = bound.task;
      return { messageId, recipientId, owner, text, cancellation: { actionId, task, epoch } };
    },

    async cancelQueued(delivery, { actionId, task, epoch }, authority) {
      const { graph, instances, receipts } = work.read();
      const job = graph.tasks.find(t => t.id === task);
      const actor = authority.principal;
      const execution = instances.find(i => i.attempt === job?.current);
      const current = authority.roster?.members.find(m => m.id === job?.target && m.leftAtRevision === undefined);
      if (authority.authorized !== true || !job || job.owner !== actor || job.epoch !== epoch ||
          !execution || execution.instance !== authority.targets[job.target]?.instance ||
          (authority.roster && (!current || current.generation !== execution.generation ||
            current.instance !== execution.instance))) {
        throw new Error("Queue cancellation denied");
      }
      const messageId = nativeId(actionId);
      const id = JSON.stringify(["paseo.cancel", messageId]);
      const key = JSON.stringify([graph.scope, authority.namespace, actor, id]);
      const replay = job.status === "cancelled" && receipts.some(r => r.key === key);
      if (!replay) {
        const action = graph.pending.find(a => a.id === actionId);
        if (action?.intent.kind !== "start" || action.intent.task !== task ||
            action.intent.attempt !== job.current || action.guard?.epoch !== epoch) {
          throw new Error("Unbound queue cancellation");
        }
        if (action.state !== "ready") return { status: "already_dispatching" };
      }
      const result = work.apply({ schema: 2, scope: graph.scope, actor, id,
        fact: { kind: "stop", task, epoch } }, authority, graph.revision);
      if (result.outcome !== (replay ? "duplicate" : "applied") ||
          !result.next.graph.tasks.some(t => t.id === task && t.status === "cancelled")) {
        throw new Error("Queue cancellation lost authority");
      }
      const { status } = await delivery.withdraw(job.target, messageId);
      return { status };
    },

    admit(request) {
      const [id] = request.messageIds;
      const bound = lookup(id);
      if (request.messageIds.length !== 1 || !bound || bound.task.owner !== request.caller.account.id ||
          bound.task.target !== request.recipientId || bound.task.input !== request.prompt ||
          bound.action.state !== "ready") return false;
      if (!work.claim(bound.action.id, facts())) return false;
      if (request.admit()) return true;
      record(bound, "rejected");
      return false;
    },

    async delivered(item, complete) {
      const bound = lookup(item.id);
      if (!bound || bound.task.target !== item.recipientId || bound.action.state !== "inflight") {
        throw new Error("Unbound delivery");
      }
      try {
        await complete(item);
      } catch (error) {
        record(bound, "unknown");
        throw error;
      }
      record(bound, "accepted");
    },

    confirm(proof) {
      const bound = lookup(proof.messageId);
      if (!bound || bound.action.state !== "unknown" || proof.recipientId !== bound.task.target ||
          proof.accountId !== bound.task.owner || proof.text !== bound.task.input ||
          proof.instance !== bound.instance || proof.instance !== facts().targets[bound.task.target]?.instance ||
          proof.digest !== createHash("sha256").update(bound.task.input).digest("hex")) {
        throw new Error("Unbound evidence");
      }
      record(bound, "accepted");
    },
  };
}
