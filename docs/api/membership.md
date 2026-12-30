# Scope membership and session control

Use `createRoster(scope)` from `agentkernel-scheduler/v2` to start a
membership record at revision zero. Each authorized `updateRoster` returns
a new record. The host commits it only if the stored revision still
matches the read revision. Commit a related task or session change in
the same transaction. Two decisions from the same revision cannot both
commit.

## Register an existing session

The host supplies the scope, expected revision, and trusted clock in
milliseconds. Only the host administrator may join or remove members.
Keep the admin flag and the caller identity out of the submitted operation.

```js
import { createRoster, updateRoster, checkAccess } from "agentkernel-scheduler/v2";

let roster = createRoster("review");
const join = member => {
  roster = updateRoster(roster, { kind: "join", member }, {
    scope: "review", revision: roster.revision, nowMs: 100, admin: true,
  });
};
join({
  id: "W", instance: "worker-7", generation: 1, kind: "session",
  role: "reviewer", visibility: "managed",
  permissions: [{ action: "report", target: "W", generation: 1 }],
});
join({
  id: "A", instance: "desktop-2", generation: 3, role: "lead",
  visibility: "managed",
  permissions: [{ action: "control", target: "W", generation: 1 }],
});
const caller = { scope: "review", actor: "A", instance: "desktop-2", generation: 3 };
roster = updateRoster(roster, { kind: "claim", target: "W", untilMs: 200 }, {
  ...caller, revision: roster.revision, nowMs: 110,
});
const lease = roster.leases.find(l => l.target === "W");
const allowed = checkAccess(roster, {
  ...caller, action: "control", target: "W", leaseEpoch: lease.epoch, nowMs: 120,
});
```

`allowed` is true. At time 200 the same request returns false.
Use the host's authenticated connection to supply `caller`.

## Scope and authority

- A permission names an action, a member ID, and the target's generation.
  A new holder of an old ID needs a higher generation. Previous grants
  for that target no longer apply. `leave` records the departure revision
  and removes affected leases.
- Use `visibility: "observe"` for read-only native children and
  `"hidden"` for internal work. Only managed members may act. Role,
  manager, profile, capabilities, model preference, and display grouping
  confer no authority.
- Check `delegate` against the recipient. Check `answer` against the
  questioner, then verify the named addressee and request ID in the
  task graph. Check `report` against the worker itself, then match the
  actual attempt, grant, and artifact. A session lease never moves a
  named approval or changes the task's owner.
- `claim` requires a free session. `renew` extends the current term.
  `handoff` gives an authorized successor the remaining time with a
  new epoch. `return` relinquishes the current lease. All three require
  the active holder and epoch. An expired lease denies control and
  remains recorded until the administrator issues `revoke`. Before
  enabling another writer, the host must fence the old writer or confirm
  it has stopped. Expiry alone provides no evidence of process exit.

Access checks return a boolean. Updates reject stale revisions, generations,
and leases with `code: "stale"`. Occupied claims report `"conflict"`.
Unauthorized changes report `"denied"`. Invalid fields raise a type or
range error. The [public contract](../../packages/agentkernel/membership.d.ts)
and [behavior tests](../../tests/sdk/v2-membership.test.mjs) define the
operations. The roster performs no authentication, persistence, or I/O.
