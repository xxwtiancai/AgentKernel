import assert from "node:assert/strict";
import test from "node:test";
import { createRoster, updateRoster, checkAccess } from "agentkernel-scheduler/v2";

const scope = "tools";
const principal = actor => ({ scope, actor, instance: actor + "-1", generation: 1 });
const access = (actor, action, target, extra) => ({ ...principal(actor), action, target, ...extra });
const allow = (target, ...actions) => actions.map(action => ({ action, target, generation: 1 }));
const member = (id, permissions, fields = {}) => ({
  id, instance: id + "-1", generation: 1, visibility: "managed", role: "reviewer", permissions, ...fields,
});
const admin = (r, op) => updateRoster(r, op, { admin: true, scope, revision: r.revision, nowMs: r.updatedAtMs });
const join = (r, member) => admin(r, { kind: "join", member });
const change = (r, actor, op, nowMs = 10) => updateRoster(r, { target: "W", ...op },
  { ...principal(actor), revision: r.revision, nowMs });

function roster() {
  let r = join(createRoster(scope), member("W", allow("W", "report"), { kind: "session" }));
  r = join(r, member("A", allow("W", "control", "delegate"), { role: "lead" }));
  return join(r, member("B", allow("W", "control", "answer"), { manager: "A" }));
}

test("M02.1 F02 replacing a member fences its old identity and inbound grants", () => {
  const before = roster();
  const report = access("W", "report", "W");
  assert.equal(checkAccess(before, report), true);
  assert.equal(checkAccess(before, { ...report, scope: "another tenant" }), false);
  assert.equal(checkAccess(before, { ...report, instance: "restarted" }), false);
  assert.equal(checkAccess(before, { ...report, generation: 2 }), false);
  const left = admin(before, { kind: "leave", id: "W" });
  assert.equal(checkAccess(left, report), false);
  assert.throws(() => join(left, member("W", [])), { code: "stale" });
  const next = join(left, member("W", [{ action: "report", target: "W", generation: 2 }],
    { instance: "restarted", generation: 2 }));
  assert.equal(checkAccess(next, report), false);
  assert.equal(checkAccess(next, { ...report, instance: "restarted", generation: 2 }), true);
  assert.equal(checkAccess(next, access("A", "delegate", "W")), false);
  assert.equal(checkAccess(before, access("A", "delegate", "W")), true);
});

test("M02.3 F11 observation grants cannot control native children or reveal hidden work", () => {
  let r = join(roster(), member("native", [], { kind: "provider", visibility: "observe" }));
  r = join(r, member("background", [], { kind: "background", visibility: "hidden" }));
  const rights = [...allow("native", "observe", "control", "delegate"), ...allow("background", "observe")];
  r = join(r, member("user", rights, { kind: "user" }));
  assert.equal(checkAccess(r, access("user", "observe", "native")), true);
  assert.equal(checkAccess(r, access("user", "observe", "background")), false);
  assert.equal(checkAccess(r, access("user", "delegate", "native")), false);
  assert.throws(() => change(r, "user", { kind: "claim", target: "native", untilMs: 20 }), { code: "denied" });
  assert.throws(() => change(r, "user", { kind: "leave", id: "W", admin: true }), { code: "denied" });
  assert.equal(checkAccess(r, access("A", "delegate", "W")), true);
});

test("M02.4 a conflicting claim cannot replace the committed controller", () => {
  const r = roster();
  const claim = { kind: "claim", target: "W", untilMs: 20 };
  const commit = change(r, "A", claim);
  const epoch = commit.leases[0].epoch;
  const stale = { ...principal("B"), revision: r.revision, nowMs: 10 };
  assert.throws(() => updateRoster(commit, claim, stale), { code: "stale" });
  assert.throws(() => change(commit, "B", claim), { code: "conflict" });
  const request = access("A", "control", "W", { leaseEpoch: epoch, nowMs: 10 });
  assert.equal(checkAccess(commit, request), true);
  assert.equal(checkAccess(commit, { ...request, nowMs: 20 }), false);
  assert.equal(checkAccess(commit, { ...request, leaseEpoch: epoch - 1 }), false);
  assert.equal(checkAccess(commit, access("A", "answer", "W")), false);
  assert.equal(checkAccess(commit, access("B", "answer", "W")), true);
  assert.equal(checkAccess(commit, access("B", "report", "W")), false);
  assert.throws(() => change(commit, "A", { kind: "renew", epoch, untilMs: 30 }, 20), { code: "stale" });
});

test("M02.4 M02.5 transfer, return and revoke invalidate old control while valid reports survive", () => {
  const r = change(roster(), "A", { kind: "claim", untilMs: 20 });
  const epoch = r.leases[0].epoch;
  const renewed = change(r, "A", { kind: "renew", epoch, untilMs: 30 });
  assert.equal(checkAccess(renewed, access("A", "control", "W", { leaseEpoch: epoch, nowMs: 25 })), true);
  const moved = change(renewed, "A", { kind: "handoff", epoch, to: "B" });
  const leaseEpoch = moved.leases[0].epoch;
  assert.ok(leaseEpoch > epoch);
  assert.equal(checkAccess(moved, access("A", "control", "W", { leaseEpoch: epoch, nowMs: 11 })), false);
  assert.equal(checkAccess(moved, access("B", "control", "W", { leaseEpoch, nowMs: 11 })), true);
  assert.equal(checkAccess(moved, access("W", "report", "W")), true);
  assert.throws(() => change(moved, "A", { kind: "return", epoch }), { code: "stale" });
  const returned = change(moved, "B", { kind: "return", epoch: leaseEpoch });
  const reclaimed = change(returned, "A", { kind: "claim", untilMs: 33 });
  const current = reclaimed.leases[0].epoch;
  assert.ok(current > leaseEpoch);
  const revoked = admin(reclaimed, { kind: "revoke", target: "W", epoch: current });
  assert.equal(checkAccess(revoked, access("A", "control", "W", { leaseEpoch: current, nowMs: 12 })), false);
});

test("F11 caller-owned metadata and stale operations cannot change a roster", () => {
  const memberA = member("A", allow("W", "observe"));
  const r = join(join(createRoster(scope), member("W", [])), memberA);
  memberA.permissions[0].action = "delegate";
  assert.equal(checkAccess(r, access("A", "observe", "W")), true);
  assert.equal(checkAccess(r, access("A", "delegate", "W")), false);
  assert.throws(() => admin(r, { kind: "unknown" }), TypeError);
  assert.throws(() => join(r, member("loop", [], { manager: "loop" })), { code: "denied" });
  assert.throws(() => join(r, member("unsafe", [], { generation: -1 })), RangeError);
});
