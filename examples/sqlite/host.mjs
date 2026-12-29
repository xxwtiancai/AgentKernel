import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { initialSnapshot, plan } from "agentkernel-scheduler/coordination";

// Each host is bound to an authorized scope. Context and permissions are local,
// synchronous reads. Never contact the provider while holding the write lock.
export function openHost(path, scope, context) {
  const initial = initialSnapshot(scope);
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS scopes (
      scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, snapshot TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS receipts (
      scope TEXT, actor TEXT, event_id TEXT, request TEXT NOT NULL, revision INTEGER NOT NULL,
      PRIMARY KEY (scope, actor, event_id)
    ) STRICT;
  `);
  db.prepare("INSERT OR IGNORE INTO scopes VALUES (?, ?, ?)")
    .run(scope, initial.revision, JSON.stringify(initial));
  const get = db.prepare("SELECT snapshot FROM scopes WHERE scope = ?");
  const update = db.prepare("UPDATE scopes SET revision = ?, snapshot = ? WHERE scope = ? AND revision = ?");
  const previous = db.prepare("SELECT request, revision FROM receipts WHERE scope = ? AND actor = ? AND event_id = ?");
  const record = db.prepare("INSERT INTO receipts VALUES (?, ?, ?, ?, ?)");
  const read = () => JSON.parse(get.get(scope).snapshot);

  function transaction(write) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const value = write();
      db.exec("COMMIT");
      return value;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  // The snapshot already contains grants and pending actions. No second queue.
  function save(snapshot, expected) {
    if (update.run(snapshot.revision, JSON.stringify(snapshot), scope, expected).changes !== 1) {
      throw new Error("revision conflict");
    }
  }

  function apply(event, expectedRevision) {
    if (event.scope !== scope) throw new Error("scope mismatch");
    return transaction(() => {
      const key = [scope, event.actor, event.id];
      const prior = previous.get(...key);
      if (prior) {
        if (!isDeepStrictEqual(JSON.parse(prior.request), event)) throw new Error("event conflict");
        return prior.revision;
      }
      const current = read();
      if (current.revision !== expectedRevision) throw new Error("revision conflict");
      const decision = plan(current, event, context(current));
      save(decision.next, decision.expectedRevision);
      record.run(...key, JSON.stringify(event), decision.next.revision);
      return decision.next.revision;
    });
  }

  // Only a successful claim authorizes a call, and only after COMMIT returns.
  function claim(id, authorize) {
    return transaction(() => {
      const state = read();
      const action = state.pending.find(a => a.id === id);
      if (!action || action.state !== "ready") return;
      const { intent, guard } = action;
      const { targets, nowMs } = context(state);
      if (!Object.hasOwn(targets, intent.target)) return;
      const target = targets[intent.target];
      if (!target || target.state === "offline") return;
      if (guard) {
        const task = state.tasks.find(t => t.id === guard.task);
        if (!task || task.epoch !== guard.epoch || (guard.attempt && task.current !== guard.attempt)) return;
      }
      if (intent.kind === "start" || intent.kind === "resume") {
        const attempt = state.attempts.find(a => a.id === intent.attempt);
        if (target.state !== "idle" || attempt?.phase !== "dispatching" ||
            attempt.stopRequested || attempt.grant !== intent.grant) return;
      }
      if (intent.kind === "deliver") {
        if (action.redeliveryUntilMs !== undefined &&
            (!target.caps.dedup || !Number.isFinite(nowMs) || nowMs >= action.redeliveryUntilMs)) return;
        if (target.state === "held" || !target.caps.routes.includes(intent.route)) return;
        if (intent.route === "wake" && target.state !== "idle") return;
        if (intent.route === "steer" && target.state !== "busy") return;
      }
      if (intent.kind === "inspect" && !target.caps.lookup) return;
      if (intent.kind === "cancel" && !target.caps.cancel) return;
      if (authorize(action, state) !== true) return;
      action.state = "inflight";
      save({ ...state, revision: state.revision + 1 }, state.revision);
      return action;
    });
  }

  return { read, apply, claim, close: () => db.close() };
}
