import { createHash } from "node:crypto";
import { nativeId } from "./receipts/bridge.mjs";
import { openStore, transaction } from "agentkernel-scheduler/sqlite";
import { canonical, decide } from "agentkernel-scheduler/v2";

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
  db.exec(`CREATE TABLE IF NOT EXISTS paseo_tool_calls (
    scope TEXT NOT NULL, invocation TEXT NOT NULL, item TEXT NOT NULL, message TEXT NOT NULL,
    payload TEXT NOT NULL, PRIMARY KEY(scope, invocation), UNIQUE(scope, item)
  ) STRICT`);
  const call = db.prepare("SELECT * FROM paseo_tool_calls WHERE scope=? AND invocation=?");
  const record = db.prepare("INSERT INTO paseo_tool_calls VALUES (?,?,?,?,?)");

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

  // Only the host supplies raw app-server frames and the exact accepted message subset.
  // Never build this record from timeline text, plugin parameters or a batch's first ID.
  function bindCodex(source, facts) {
    return transaction(db, () => {
      const { account, epoch, agent, instance, threadId, turnId, requestId, inputs, submitted, tool } = source;
      authorize(facts, "@host", epoch);
      const unknown = { outcome: "unknown" };
      if (!Array.isArray(inputs) || inputs.length !== 1 ||
          !Array.isArray(submitted) || submitted.length !== 1) return unknown;
      const [raw] = inputs;
      if (raw?.threadId !== threadId || raw.turnId !== turnId || raw.item?.type !== "userMessage" ||
          !raw.item.clientId || raw.item.clientId !== submitted[0] || tool?.threadId !== threadId ||
          tool.turnId !== turnId || tool.tool !== "ak_report" || tool.namespace != null) return unknown;
      required(agent, instance, threadId, turnId, raw.item.id, tool.callId);
      if (!Number.isSafeInteger(requestId)) required(requestId);
      const messageId = raw.item.clientId;
      const row = byMessage.get(scope, messageId);
      const content = raw.item.content;
      if (!row || !Array.isArray(content) || content.length !== 1 || content[0]?.type !== "text" ||
          typeof content[0].text !== "string" ||
          digest(Buffer.from(content[0].text)) !== row.instruction) return unknown;
      const { attempt, grant } = JSON.parse(row.binding);
      const args = tool.arguments;
      if (typeof args?.result !== "string") return unknown;
      const body = Object.keys(args).length === 1
        ? { attempt, grant, result: args.result, outcome: "succeeded" }
        : args;
      if (body.attempt !== attempt || body.grant !== grant ||
          !["succeeded", "failed"].includes(body.outcome) ||
          Object.keys(body).some(k => !["attempt", "grant", "result", "outcome"].includes(k))) return unknown;
      const callId = canonical([agent, instance, threadId, turnId, requestId, tool.callId]);
      const item = canonical([agent, instance, threadId, raw.item.id]);
      const payload = digest(Buffer.from(canonical(body)));
      const caller = { agent, instance, account, epoch, callId, artifact: source.artifact.slice() };
      const prior = call.get(scope, callId);
      if (prior && (prior.message !== messageId || prior.item !== item || prior.payload !== payload)) {
        throw new Error("Conflicting tool invocation");
      }
      accept({ ...caller, messageId }, facts);
      if (!prior) record.run(scope, callId, item, messageId, payload);
      return { outcome: "bound", caller, report: body };
    });
  }

  function eventFor(caller, payload, facts) {
    authorize(facts, caller.agent, caller.epoch);
    required(caller.agent, caller.instance, caller.callId);
    const row = byCall.get(scope, caller.agent, caller.instance, caller.callId);
    checkProof(row, caller);
    const proof = call.get(scope, caller.callId);
    if (proof && proof.payload !== digest(Buffer.from(canonical(payload)))) {
      throw new Error("Tool arguments changed after binding");
    }
    const { attempt, grant } = JSON.parse(row.binding);
    if (facts.instance !== row.instance || payload.attempt !== attempt || payload.grant !== grant) {
      throw new Error("Report does not match the host invocation");
    }
    return {
      schema: 2, scope, actor: row.agent, id: canonical(["report", row.message, row.invocation]),
      fact: { kind: "report", attempt, grant, result: payload.result, outcome: payload.outcome },
    };
  }

  function preview(caller, payload, facts) {
    const own = !db.isTransaction;
    if (own) db.exec("BEGIN");
    try {
      const { outcome, expectedRevision } = decide(store.read(), eventFor(caller, payload, facts), facts);
      return { outcome, expectedRevision };
    } finally {
      if (own) db.exec("ROLLBACK");
    }
  }

  function report(caller, payload, facts) {
    return transaction(db, () => store.apply(eventFor(caller, payload, facts), facts));
  }

  return { reserve, accept, bindCodex, preview, report };
}
