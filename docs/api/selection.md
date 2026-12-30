# Selecting one allocation

Use `selectWork` from `agentkernel-scheduler/v2` for a preview or a host-owned transaction. Provide the entire competition set across domains, including blocked records, with a stable global order. A candidate ID names one submission. Use a new ID for another submission or attempt. The host authenticates the caller and supplies the current permissions, dependencies, target instance, stop status and reachability as facts. Record any disqualifying reason in `blocked`.

```js
import { selectWork } from "agentkernel-scheduler/v2";

const candidates = [
  { id: "review", tenant: "site", parent: "release", order: 1, enqueuedAtMs: 0,
    needs: [{ pool: "writers", units: 1 }, { pool: "workspace", units: 1 }] },
];
const pools = [
  { id: "writers", capacity: 3, used: 2 },
  { id: "workspace", capacity: 1, used: 0 },
];
const preview = selectWork(candidates, pools, { nowMs: 5 });
```

Read `preview.selected` for the proposed ID and `preview.reasons` for blocking conditions. Recheck authorization and the availability of every pool. Save `preview.cursor` only with a successful allocation in the same write transaction. Discard it on a failed check. Calling this pure function never obtains a permit. Two hosts that can only see their own queues cannot use it to guarantee shared fairness.

Capacity is a hard limit. Zero denies new work, null means unlimited, and pause takes precedence. Normalize any upstream convention for zero before constructing the inputs. Count reservations, live use, uncertain use and out-of-band occupancy once in `used`. After shrinking, allow active work to finish. The next candidate must fit every requested dimension. A request larger than one hard limit is unsatisfiable. The scheduler reports a missing pool or a nonempty blocking reason without substituting a different account.

Fair selection rotates tenants, then parents within each tenant. A fixed set of N continuously eligible siblings receives one opportunity each within N successful choices at that level. New siblings join at the back. Inside a parent lane, alternate manual and ordinary work when both are present, then compare priority plus one point per aging period, with stable order for ties. The default period is one second. Strict priority, earliest deadline, aging and FIFO are separate policies. A deadline ranks work. Use `expiresAtMs` to enforce a timeout and `readyAtMs` to defer dispatch.

A feasible request for multiple units or multiple finite pools blocked by existing use gets a turn to accumulate capacity after one round of successful selections. Disjoint requests accumulate independently. When they need the same pool, the earlier request protects its share first. Any surplus remains subject to the same tenant and parent rotation. Unrelated pools and surplus capacity remain usable. A reservation does not preempt a holder, so a holder that never exits gives no wall-clock bound. Explicit selection with `requested` checks the same constraints and never substitutes a fallback task. The caller must authorize explicit selection separately.
