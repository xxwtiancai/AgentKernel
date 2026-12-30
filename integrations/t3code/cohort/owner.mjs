import { randomUUID } from "node:crypto";

export const schema = `CREATE TABLE IF NOT EXISTS agentkernel_t3_owners (
  thread TEXT NOT NULL, role TEXT NOT NULL, generation INTEGER NOT NULL CHECK(generation > 0),
  holder TEXT NOT NULL, mode TEXT NOT NULL, PRIMARY KEY(thread,role)
) STRICT`;

export function install(db) {
  db.exec(schema);
}

const bindings = new WeakMap();
const key = (thread, role) => JSON.stringify([thread, role]);
const missing = (thread, role) => Object.freeze({ thread, role, generation: 0, holder: "", mode: "native" });

function stale() {
  throw Object.assign(new Error("Superseded T3 decision"), { code: "stale" });
}

function status(db, thread, role) {
  return db.prepare("SELECT * FROM agentkernel_t3_owners WHERE thread=? AND role=?")
    .get(thread, role) ?? missing(thread, role);
}

function same(current, expected) {
  return current.thread === expected.thread && current.role === expected.role &&
    current.generation === expected.generation && current.mode === expected.mode && current.holder === expected.holder;
}

export function attachController(runtime, db, thread, role = "delivery", expected = missing(thread, role)) {
  if (!runtime || typeof runtime !== "object" || typeof thread !== "string" || !thread.trim() ||
      !["delivery", "dispatch"].includes(role)) throw new TypeError("Invalid T3 authority");
  const row = status(db, thread, role);
  if (!same(row, expected)) stale();
  const controls = bindings.get(runtime) ?? new Map();
  controls.set(key(thread, role), { db, proof: Object.freeze({ ...row }) });
  bindings.set(runtime, controls);
}

export function transfer(db, prior, mode) {
  if (!["native", "shadow", "kernel"].includes(mode) || !Number.isSafeInteger(prior.generation + 1)) {
    throw new TypeError("Invalid T3 control");
  }
  if (db.isTransaction) throw new Error("Switch outside the parent write transaction");
  const { thread, role, generation } = prior;
  const holder = randomUUID();
  const result = generation === 0
    ? db.prepare("INSERT OR IGNORE INTO agentkernel_t3_owners VALUES (?, ?, 1, ?, ?)").run(thread, role, holder, mode)
    : db.prepare(`UPDATE agentkernel_t3_owners SET generation=generation+1, holder=?, mode=?
        WHERE thread=? AND role=? AND generation=? AND holder=? AND mode=?`)
      .run(holder, mode, thread, role, generation, prior.holder, prior.mode);
  if (result.changes !== 1) stale();
  return Object.freeze({ thread, role, holder, mode, generation: generation + 1 });
}

export function switchCohort(runtime, thread, expected, mode, observe, role = "delivery") {
  if (observe !== undefined && typeof observe !== "function") throw new TypeError("Invalid observer");
  const control = bindings.get(runtime)?.get(key(thread, role));
  if (!control || control.proof.generation !== expected) stale();
  control.proof = transfer(control.db, control.proof, mode);
  control.observe = observe;
  return control.proof.generation;
}

export function currentClaim(runtime, thread, role) {
  return bindings.get(runtime)?.get(key(thread, role))?.proof ?? missing(thread, role);
}

export function checkClaim(runtime, prior) {
  const controller = bindings.get(runtime)?.get(key(prior.thread, prior.role));
  const current = controller?.proof ?? missing(prior.thread, prior.role);
  if (!same(current, prior) || (controller && !same(status(controller.db, prior.thread, prior.role), prior))) stale();
}

export function authority(runtime, thread, role) {
  const controller = bindings.get(runtime)?.get(key(thread, role));
  return { proof: controller?.proof ?? missing(thread, role), observe: controller?.observe };
}
