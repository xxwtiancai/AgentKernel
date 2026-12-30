import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { initialSnapshot, plan } from "agentkernel-scheduler/coordination";

export function open(file, { scope, context, execute }) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS projects(scope TEXT PRIMARY KEY, snapshot TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events(scope TEXT, actor TEXT, id TEXT, fact TEXT NOT NULL,
      PRIMARY KEY(scope, actor, id));
  `);
  db.prepare("INSERT OR IGNORE INTO projects VALUES (?, ?)").run(scope, JSON.stringify(initialSnapshot(scope)));
  const load = db.prepare("SELECT snapshot FROM projects WHERE scope = ?");
  const save = db.prepare("UPDATE projects SET snapshot = ? WHERE scope = ?");
  const find = db.prepare("SELECT fact FROM events WHERE scope = ? AND actor = ? AND id = ?");
  const record = db.prepare("INSERT INTO events VALUES (?, ?, ?, ?)");
  const read = () => JSON.parse(load.get(scope).snapshot);

  function write(update) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const state = read();
      const result = update(state);
      save.run(JSON.stringify(state), scope);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function apply(state, actor, fact, id = randomUUID()) {
    const host = context(state);
    if (actor !== "@host" && !Object.hasOwn(host.targets, actor)) throw new Error("Unknown actor");
    if (fact.kind === "submit" && (!host.owners.includes(actor) || !Object.hasOwn(host.targets, fact.to))) {
      throw new Error("Unauthorized assignment");
    }
    if (fact.kind === "handoff" && !host.owners.includes(fact.to)) throw new Error("Unauthorized transfer");
    if (fact.kind === "post" && fact.mail.kind === "answer") {
      const task = state.tasks.find(t => t.id === fact.mail.task);
      const { artifact } = JSON.parse(fact.mail.body);
      if (!artifact || artifact !== JSON.parse(task.input).artifact) throw new Error("Artifact mismatch");
    }
    if (fact.kind === "retry" && fact.at !== undefined) {
      if (!Number.isSafeInteger(fact.at)) throw new Error("Invalid retry time");
      const task = state.tasks.find(t => t.id === fact.task);
      if (task.epoch === fact.epoch && task.status === "failed") task.retryAt = fact.at;
    }
    const delayed = new Set(state.tasks.filter(t => t.retryAt > host.nowMs).map(t => t.id));
    const options = { ...host, eligible: host.eligible.filter(t => !delayed.has(t)) };
    const decision = plan(state, { schema: 1, scope, actor, id, fact }, options);
    Object.assign(state, decision.next);
    if (fact.kind === "report" && decision.reasons.some(r => r.code === "stale" || r.code === "conflict")) {
      (state.late ??= []).push(fact);
    }
    return decision.actions.some(a => a.intent.kind === "start" || a.intent.kind === "resume");
  }

  function send(actor, id, fact) {
    write(state => {
      const previous = find.get(scope, actor, id);
      if (previous) {
        if (!isDeepStrictEqual(JSON.parse(previous.fact), fact)) throw new Error("Event conflict");
        return;
      }
      const started = apply(state, actor, fact, id);
      if (fact.kind === "tick" && started) {
        while (apply(state, actor, fact)) continue;
      }
      record.run(scope, actor, id, JSON.stringify(fact));
    });
  }

  async function run(id) {
    const claim = write(state => {
      const action = state.pending.find(a => a.id === id && a.state === "ready");
      if (!action) return;
      const { intent, guard, redeliveryUntilMs } = action;
      const { targets, nowMs } = context(state);
      const target = targets[intent.target];
      if (!target || target.state === "offline") return;
      if (guard) {
        const task = state.tasks.find(t => t.id === guard.task);
        if (task?.epoch !== guard.epoch || (guard.attempt && guard.attempt !== task.current)) return;
      }
      if (intent.kind === "start" || intent.kind === "resume") {
        const turn = state.attempts.find(a => a.id === intent.attempt);
        if (target.state !== "idle" || turn?.grant !== intent.grant || turn.stopRequested) return;
      }
      if (intent.kind === "deliver") {
        if (target.state === "held" || !target.caps.routes.includes(intent.route)) return;
        if (intent.route === "steer" && target.state !== "busy") return;
        if (intent.route === "wake" && target.state !== "idle") return;
        if (redeliveryUntilMs !== undefined && (!target.caps.dedup || nowMs >= redeliveryUntilMs)) return;
      }
      if (intent.kind === "cancel" && !target.caps.cancel) return;
      if (intent.kind === "inspect" && !target.caps.lookup) return;
      action.state = "inflight";
      state.revision++;
      return { action, state };
    });
    if (!claim) return false;
    const { kind, target, attempt, grant, original } = claim.action.intent;
    let result;
    try {
      result = await execute(claim.action, claim.state);
    } catch (error) {
      write(state => apply(state, "@host", { kind: "receipt", action: original ?? id, evidence: "unknown" }));
      throw error;
    }
    write(state => {
      if (result.kind === "receipt") {
        apply(state, "@host", { ...result, action: original ?? id });
      } else {
        if (!["start", "resume"].includes(kind) || !["park", "report"].includes(result.kind)) {
          throw new Error("Invalid worker outcome");
        }
        apply(state, target, { ...result, attempt, grant });
        if (result.kind === "report") apply(state, "@host", { kind: "release", grant });
      }
    });
    return true;
  }

  return { send, read, run, close: () => db.close() };
}
