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
      return { messageId, recipientId: bound.task.target, owner: bound.task.owner, text: bound.task.input };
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
