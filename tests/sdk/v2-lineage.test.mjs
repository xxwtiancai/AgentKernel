import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { planFollowUp } from "agentkernel-scheduler/v2";

const version = { scope: "workspace-1", revision: 3, epoch: 8 };
const grant = { ...version, allowedDispatches: ["A", "B", "C", "D"] };
function row(id, previous = null, extra = {}) {
  return { id, previous, worker: true, federated: false, status: "completed", ...extra };
}
function snapshot(dispatches, resources = []) {
  return { ...version, complete: true, dispatches, resources };
}
function plan(view, dispatch = "A", type = "status", authority = grant) {
  return planFollowUp(view, { dispatch, type }, authority);
}
const terminal = { id: "terminal", origin: "A", owner: "A", former: [] };

test("OR07 the two reference functions match the frozen Orca source inventory", () => {
  const path = new URL("./v2-lineage-origin.mts", import.meta.url);
  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  const hash = (start, end) => createHash("sha256").update(lines.slice(start - 1, end).join("\n")).digest("hex");
  assert.equal(hash(15, 64), "4f3a2c04531daee72cdf0e26c158446b391ed1729c2fd226817b440abedf593b");
  assert.equal(hash(66, 93), "906764d7d8a430d61b9243d014a6efad10dcbfc66e42afedd596c00689a66c29");
});

test("OR07 broken chains, forks and cycles cannot select even an active destination", () => {
  for (const view of [
    snapshot([row("A", "absent")]),
    snapshot([row("A"), row("B", "A"), row("C", "A")]),
    snapshot([row("A", "B"), row("B", "A")]),
    snapshot([row("A", null, { status: "pending" }), row("B", "B")]),
    snapshot([row("A"), row("A")]),
    snapshot([row("A")], [{ ...terminal, owner: "missing" }]),
    snapshot([row("A")], [{ ...terminal, origin: "missing" }]),
    snapshot([row("A")], [{ ...terminal, former: ["missing"] }]),
    snapshot([row("A"), row("B", "A"), row("C")], [{ ...terminal, owner: "C", former: ["A"] }]),
    snapshot([row("A"), row("B", "A")], [{ ...terminal, former: ["B"] }]),
    snapshot([row("A")], [terminal, { ...terminal, id: "duplicate-owner" }]),
  ]) {
    assert.deepEqual(plan(view), { kind: "unknown", reason: "invalid" });
  }
});

test("OR07 absent, partial or stale evidence and revoked destinations cannot create a receiver", () => {
  const view = snapshot([row("A"), row("B", "A")]);
  assert.deepEqual(plan(view, "D"), { kind: "unknown", reason: "missing" });
  assert.deepEqual(plan({ ...view, complete: false }), { kind: "unknown", reason: "incomplete" });
  for (const mismatch of [{ scope: "other" }, { revision: 4 }, { epoch: 9 }]) {
    assert.deepEqual(plan({ ...view, ...mismatch }), { kind: "unknown", reason: "stale" });
  }
  for (const allowedDispatches of [[], ["A"], ["B"]]) {
    assert.deepEqual(plan(view, "A", "status", { ...grant, allowedDispatches }), { kind: "unknown", reason: "denied" });
  }
  const forged = { dispatch: "A", type: "status", allowedDispatches: ["A", "B"] };
  assert.deepEqual(planFollowUp(view, forged, { ...grant, allowedDispatches: [] }), { kind: "unknown", reason: "denied" });
});

test("OR07 active addresses keep their mailbox and superseded ones redirect to the live dispatch", () => {
  for (const status of ["pending", "dispatched"]) {
    const view = snapshot([row("A"), row("B", "A", { status })]);
    assert.deepEqual(plan(view, "B"), { kind: "mailbox", dispatch: "B" });
    assert.deepEqual(plan(view, "A", "question"), { kind: "steer", dispatch: "B" });
  }
});

test("HO16 only three message types can nominate a local worker for admission", () => {
  for (const type of ["status", "handoff", "dispatch"]) {
    assert.deepEqual(plan(snapshot([row("A")]), "A", type), { kind: "start", dispatch: "A" });
  }
  for (const type of ["worker_done", "merge_ready", "escalation", "decision_gate", "question", "heartbeat"]) {
    assert.deepEqual(plan(snapshot([row("A")]), "A", type), { kind: "mailbox", dispatch: "A" });
    assert.deepEqual(plan(snapshot([row("A"), row("B", "A")]), "A", type), { kind: "steer", dispatch: "B" });
  }
  for (const extra of [{ worker: false }, { federated: true }]) {
    const view = snapshot([row("A"), row("B", "A", extra)]);
    assert.deepEqual(plan(view), { kind: "steer", dispatch: "B" });
    assert.deepEqual(plan(view, "B"), { kind: "mailbox", dispatch: "B" });
  }
});

test("OR07 failed descendants inherit the nearest worker but use the latest dispatch", () => {
  const view = snapshot([
    row("C", "B", { status: "failed", worker: false }),
    row("A"), row("B", "A", { worker: false }),
  ], [terminal]);
  const before = structuredClone(view);
  for (const dispatch of ["C", "B", "A"]) {
    assert.deepEqual(plan(view, dispatch), { kind: "start", dispatch: "C", resource: "terminal" });
  }
  assert.deepEqual(view, before);
  assert.deepEqual(plan(view, "B", "handoff", { ...grant, allowedDispatches: ["B", "C"] }),
    { kind: "unknown", reason: "denied" });
  const replacement = { id: "next", origin: "B", owner: "B", former: [] };
  assert.deepEqual(plan({ ...view, resources: [terminal, replacement] }), { kind: "steer", dispatch: "C" });
});

test("OR07 direct custody transfer and explicit continuations converge on the same receiver", () => {
  const resource = { ...terminal, owner: "C", former: ["A", "B"] };
  for (const previous of [null, "B"]) {
    const view = snapshot([row("A"), row("B", "A"), row("C", previous, { worker: false })], [resource]);
    assert.deepEqual(plan(view), { kind: "start", dispatch: "C", resource: "terminal" });
    assert.deepEqual(plan(view, "B"), plan(view));
  }
  const live = snapshot([row("A"), row("C", null, { status: "dispatched" })],
    [{ ...terminal, owner: "C", former: ["A"] }]);
  assert.deepEqual(plan(live), { kind: "steer", dispatch: "C" });
});

test("OR07 a resource cannot borrow an unrelated worker or reverse the custody chain", () => {
  const transferred = { ...terminal, owner: "B" };
  const unrelated = row("B", null, { worker: false });
  for (const view of [
    snapshot([row("A"), unrelated], [transferred]),
    snapshot([row("A", "B"), unrelated], [transferred]),
    snapshot([row("A", "B"), unrelated], [{ ...transferred, former: ["A"] }]),
    snapshot([row("A"), unrelated, row("C")], [{ ...transferred, former: ["C"] }]),
    snapshot([row("A"), row("B", "A")], [terminal, { ...transferred, id: "same-origin" }]),
    snapshot([row("A"), unrelated], [terminal,
      { id: "other", origin: "B", owner: "B", former: ["A"] }]),
    snapshot([row("A"), unrelated, row("C")], [
      { ...transferred, former: ["A"] },
      { id: "other", origin: "C", owner: "C", former: ["A"] },
    ]),
  ]) assert.deepEqual(plan(view, "B"), { kind: "unknown", reason: "invalid" });
  assert.deepEqual(plan(snapshot([row("A"), row("B", "A", { worker: false })], [transferred]), "B"),
    { kind: "start", dispatch: "B", resource: "terminal" });
});

test("OR07 an empty failed follow-up carries its predecessor's transfer to the current owner", () => {
  const moved = { ...terminal, owner: "C", former: ["A"] };
  const empty = row("B", "A", { status: "failed", worker: false });
  const owner = row("C", null, { worker: false });
  const view = snapshot([owner, empty, row("A")], [moved]);
  for (const address of ["A", "B", "C"]) {
    assert.deepEqual(plan(view, address), { kind: "start", dispatch: "C", resource: "terminal" });
  }
  const failedAgain = row("D", "B", { status: "failed", worker: false });
  assert.deepEqual(plan(snapshot([...view.dispatches, failedAgain], [moved]), "D"), plan(view));
  for (const competing of [{ ...empty, status: "completed" }, { ...empty, worker: true }]) {
    assert.deepEqual(plan(snapshot([owner, competing, row("A")], [moved])), { kind: "unknown", reason: "invalid" });
  }
  assert.deepEqual(plan(view, "A", "status", { ...grant, allowedDispatches: ["A", "B"] }),
    { kind: "unknown", reason: "denied" });
});

test("OR07 identical IDs in a different scope, revision or handoff epoch never share a cached route", () => {
  const first = snapshot([row("A"), row("B", "A")], [terminal]);
  for (const change of [{ scope: "workspace-2" }, { revision: 5 }, { epoch: 10 }]) {
    const next = { ...snapshot([row("A"), row("D", "A", { status: "pending" })]), ...change };
    assert.deepEqual(plan(first), { kind: "start", dispatch: "B", resource: "terminal" });
    assert.deepEqual(plan(next, "A", "handoff", { ...grant, ...change }), { kind: "steer", dispatch: "D" });
  }
});

test("OR07 malformed facts cannot manufacture eligibility and a long chain needs no recursion", () => {
  for (const extra of [{ status: "removed" }, { worker: "yes" }, { federated: undefined }]) {
    assert.throws(() => plan(snapshot([row("A", null, extra)])), TypeError);
  }
  assert.throws(() => plan(snapshot([row("A")]), "A", "unknown"), TypeError);
  const rows = Array.from({ length: 12000 }, (_, i) => row(String(i), i ? String(i - 1) : null));
  assert.deepEqual(plan(snapshot(rows), "0", "dispatch", { ...grant, allowedDispatches: ["0", "11999"] }),
    { kind: "start", dispatch: "11999" });
});
