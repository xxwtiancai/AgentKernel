# Sharing a SQLite allocation queue

Use `openAllocator` from `agentkernel-scheduler/sqlite` when several domains contend for the same resources. All writers must use the same local SQLite database and authority ID. A different authority is safe only for physically isolated resources. Use the [selection API](selection.md) to preview choices. The allocator stores the queue, cursor and grants in the same transaction.

```js
import { openAllocator } from "agentkernel-scheduler/sqlite";

const queue = openAllocator("work.sqlite", "builds");
queue.configure(1, [
  { id: "account", capacity: 1, used: 0 },
  { id: "workspace-A", capacity: 1, used: 0 },
]);
queue.enqueue({
  id: "A:build:1", scope: "A", holder: "build", instance: "runner-7",
  tenant: "org", parent: "release", enqueuedAtMs: 10,
  needs: [{ pool: "account", units: 1 }, { pool: "workspace-A", units: 1 }],
});
const cycle = { id: "tick-1", budget: 1, leaseMs: 5000 };
const result = queue.step(cycle, 20);
```

The host owns these operations. Authenticate the sender before you register a request. Bind the scope, holder and instance to trusted host records. The request ID names one immutable submission across all domains. Repeating it returns its original order. Changed content raises a conflict. A holder within a scope can have one open request. Include its entire set of shared and exclusive requirements up front. For an exclusive lock, request the whole pool. This disallows incremental acquisition while a holder already occupies resources.

Each authority accepts 10,000 queued requests across all of its domains. At that limit a new submission throws a `RangeError` with `code: "queue_full"` and `limit: 10000`. The exported `AllocationQueueFullError` type describes those fields. Retrying an unchanged request still returns its original order. A committed reservation or a successful cancellation frees one queue entry. A reservation still occupies its resource pools.

## Set availability

`configure(version, pools)` replaces the full list of pools. Start with a positive integer version. Advance it whenever the host's capacities or external occupancy change. An older version or changed contents at the same version fail. Set `used` to out-of-band occupancy only. A call to `read()` includes occupied grants in its totals, so do not feed those totals back into the next configuration.

Shrinking or pausing a pool blocks new starts that no longer fit. It leaves existing grants in place. Zero capacity pauses admission. A null capacity removes the upper bound for that pool, subject to safe integer accounting. The authority refuses to remove an occupied pool.

## Commit each decision

`step(cycle, nowMs, accept?, blocked?)` attempts one reservation. Pass a monotonic host time in milliseconds. The first step freezes the enrollment watermark, budget and policy for the cycle. Keep the cycle ID and arguments stable until the receipt closes. After a restart, continue the open cycle with the current time. Later submissions retain their place in the rotation but wait for a newer cycle. The allocator sets `order` and `deferred`. Callers must omit both when registering a request.

Pass an array of `{ id, code }` for temporary exclusions such as a model window, revoked permission or busy checkout. An excluded item remains queued. Recheck the target and authorization before accepting a reservation.

| Status | Effect |
| --- | --- |
| `reserved` | All requested units, one opportunity and the next cursor commit together. The result contains the grant. |
| `refused` | The host declined the proposed reservation. Its callback writes roll back. No grant, cursor change or budget charge occurs. Recheck the host facts before retrying. |
| `idle` | No eligible request fit. The cycle closes and the result lists blocking reasons. |
| `replay` | The closed cycle returns its prior receipt. No new reservation occurs. |

Pass an existing connection if the host needs to persist its own intent in the same transaction. The optional synchronous `accept(grant)` callback uses that connection and must return a boolean. It runs under a savepoint. Avoid external effects in this callback. An outer transaction can roll back the intent and reservation together. A claim requires the outermost transaction to have committed.

## Start and reconcile

Supply an independently authenticated `identity` with `authorized`, `scope`, `holder` and `instance`. Recheck it against the live host before each call. Keep this record separate from request data and grant contents.

1. Call `claim(grant, nowMs, identity)` immediately before the effect. Only a true result allows a start. This changes the reservation to `inflight`. Another process cannot claim it again.
2. Call `observe(grant, "running", identity)` after a confirmed start. Use `"unknown"` for an unresolved launch. The reservation still counts in full.
3. Record `"exited"` only after observing real exit and resource release. Use `"not-started"` only when the host can prove nonexecution and exclude a late start. This evidence cannot release a confirmed running grant. A duplicate, changed, stale or unauthorized observation returns false.

Expiry prevents a new claim. It never frees the resources automatically. On restart, use `read().held` to reconcile the full grant with its original instance. If the process is still alive or proof is missing, retain the grant. Use `cancel(requestId, identity)` for queued requests only.

`close()` closes a connection opened by path. An injected connection stays with its host. The allocator uses SQLite rollback journals and retains request and cycle history for replay. It reads the open candidate set for each step. The single-database transaction does not cover other databases or an external executor.

## Yield one turn while retaining a worktree

Declare `turnPool` on the parent request before enqueueing it. Include one unit of that pool and all resident resource requirements in `needs`. Register the child in the same authority and scope before giving up the turn.

Once the execution host confirms that the running parent has yielded its turn, call `queue.park(grant, { child, turnReleased: true }, identity)`. Supply the exact queued child request and the authenticated parent identity. The allocator records the waiting relationship and frees only the declared turn in one transaction. Repeating the call returns false. The parent's other resources remain occupied until evidence of exit.

`read().held` exposes the child ID as `parkedFor`. If the retained parent allocation alone prevents the child from acquiring a required pool, `step` reports `{ id, code: "deadlock", pool }`. A separate snapshot pool allows a read-only child to run without taking the parent's worktree. An unrelated busy holder has no explicit waiting relationship and produces an ordinary capacity constraint. All parked parents on that authority participate in the check. A writer blocked by their retained capacity cannot reserve another slot until it could run. This keeps the yielded turn available to the child. The check removes parents whose children could complete after unrelated work exits, then reports any remaining circular waits, including a direct conflict with a parent. It never evicts a holder or silently drops a lock.

For nested waits the allocator follows every active parked edge to the pending descendant. Ancestors keep their resident resources while an intermediate child gives up its turn. A competing writer waiting for an ancestor's release cannot preempt the last slot needed by that descendant.
