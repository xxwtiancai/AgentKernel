import { createHash } from "node:crypto";
import { nativeId } from "./receipts/bridge.mjs";
import { openStore, transaction } from "agentkernel-scheduler/sqlite";
import { canonical } from "agentkernel-scheduler/v2";

function required(...values) {
  if (values.some(value => typeof value !== "string" || !value.trim())) {
    throw new TypeError("Missing report identity");
  }
}

function digest(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("Expected host artifact bytes");
  return createHash("sha256").update(bytes).digest("hex");
}

function checkProof(row, proof) {
  required(proof.callId, proof.agent, proof.instance, proof.account);
  if (!row || row.agent !== proof.agent || row.instance !== proof.instance ||
      row.account !== proof.account || row.epoch !== proof.epoch ||
      row.digest !== digest(proof.artifact)) throw new Error("Unbound Paseo invocation");
}

export function openReports(db, scope) {
  const store = openStore(db, scope);
  db.exec(`CREATE TABLE IF NOT EXISTS paseo_operations (
    scope TEXT NOT NULL, operation TEXT NOT NULL, action TEXT NOT NULL, message TEXT NOT NULL,
    account TEXT NOT NULL, epoch INTEGER NOT NULL, agent TEXT NOT NULL, instance TEXT NOT NULL,
    digest TEXT NOT NULL, instruction TEXT NOT NULL, binding TEXT NOT NULL, invocation TEXT,
    PRIMARY KEY (scope, operation), UNIQUE (scope, action), UNIQUE (scope, message),
    UNIQUE (scope, agent, instance, invocation)
  ) STRICT`);
  const previous = db.prepare("SELECT * FROM paseo_operations WHERE scope=? AND operation=?");
  const byMessage = db.prepare("SELECT * FROM paseo_operations WHERE scope=? AND message=?");
  const byCall = db.prepare(`SELECT * FROM paseo_operations
    WHERE scope=? AND agent=? AND instance=? AND invocation=?`);
  const insert = db.prepare(`INSERT INTO paseo_operations
    (scope,operation,action,message,account,epoch,agent,instance,digest,instruction,binding)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const attach = db.prepare(`UPDATE paseo_operations SET invocation=?
    WHERE scope=? AND message=? AND invocation IS NULL`);

  function authorize(facts, actor, epoch) {
    required(actor, facts.instance, facts.namespace);
    if (facts.authorized !== true || facts.principal !== actor || facts.mode !== "L2" ||
        facts.generation !== store.read().generation || !Number.isSafeInteger(epoch) || epoch < 1) {
      throw new Error("Unverified authority");
    }
  }

  function reserve(actionId, request, facts) {
    return transaction(db, () => {
      const { account, source, operation, epoch, body, artifact } = request;
      authorize(facts, "@host", epoch);
      required(actionId, account, source, operation, body);
      const key = canonical([source, account, operation]);
      const hash = digest(artifact);
      const instruction = digest(Buffer.from(body));
      const state = store.read();
      const action = state.graph.pending.find(a => a.id === actionId);
      if (!action || action.state !== "inflight" || !["start", "resume"].includes(action.intent.kind)) {
        throw new Error("Expected a claimed execution");
      }
      const { target, task, attempt, grant } = action.intent;
      const owner = state.graph.tasks.find(t => t.id === task);
      const turn = state.instances.find(t => t.attempt === attempt && t.grant === grant);
      const execution = state.graph.attempts.find(t => t.id === attempt);
      if (!owner || owner.owner !== account || owner.input !== body || owner.current !== attempt ||
          owner.epoch !== action.guard.epoch ||
          execution?.stopRequested || !turn || turn.instance !== facts.targets[target]?.instance) {
        throw new Error("Stale dispatch");
      }
      const prior = previous.get(scope, key);
      if (prior) {
        if (prior.action !== actionId || prior.epoch !== epoch || prior.digest !== hash ||
            prior.instruction !== instruction) throw new Error("Conflicting Paseo operation");
        return JSON.parse(prior.binding);
      }
      const binding = { messageId: nativeId(actionId), task, attempt, grant };
      insert.run(scope, key, actionId, binding.messageId, account, epoch, target, turn.instance,
        hash, instruction, canonical(binding));
      return binding;
    });
  }

  function accept(proof, facts) {
    return transaction(db, () => {
      authorize(facts, "@host", proof.epoch);
      required(proof.messageId);
      const row = byMessage.get(scope, proof.messageId);
      checkProof(row, proof);
      if (row.instance !== facts.targets[row.agent]?.instance) throw new Error("Stale session");
      if (row.invocation === proof.callId) return;
      const { attempt, grant, task } = JSON.parse(row.binding);
      const { graph } = store.read();
      const turn = graph.attempts.find(a => a.id === attempt);
      const current = graph.tasks.find(t => t.id === task);
      if (!turn || turn.stopRequested || turn.grant !== grant || current?.current !== attempt ||
          !["active", "uncertain"].includes(current.status)) throw new Error("Stale invocation");
      if (row.invocation !== null || attach.run(proof.callId, scope, proof.messageId).changes !== 1) {
        throw new Error("Message already bound");
      }
    });
  }

  function report(caller, payload, facts) {
    return transaction(db, () => {
      authorize(facts, caller.agent, caller.epoch);
      required(caller.agent, caller.instance, caller.callId);
      const row = byCall.get(scope, caller.agent, caller.instance, caller.callId);
      checkProof(row, caller);
      const { attempt, grant } = JSON.parse(row.binding);
      if (facts.instance !== row.instance || payload.attempt !== attempt || payload.grant !== grant) {
        throw new Error("Report does not match the host invocation");
      }
      return store.apply({
        schema: 2, scope, actor: row.agent, id: canonical(["report", row.message, row.invocation]),
        fact: { kind: "report", attempt, grant, result: payload.result, outcome: payload.outcome },
      }, facts);
    });
  }

  return { reserve, accept, report };
}
