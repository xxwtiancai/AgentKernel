# Reserving model usage in SQLite

Use `openBudget(db, account, rules)` from `agentkernel-scheduler/sqlite` with the [allocation queue](allocation.md). The budget and the queue must share one SQLite connection. The host owns that connection. The account identifies a single billing authority across domains. Opening an existing account with different rules fails.

## Reserve before dispatch

```js
import { openAllocator, openBudget } from "agentkernel-scheduler/sqlite";

const queue = openAllocator(db, "team");
const budget = openBudget(db, "org/provider-key", [
  { mode: "hard", metric: "launches", limit: 5, windowMs: 1000 },
  { mode: "hard", metric: "costMicros", limit: 20000 },
  { mode: "warn", metric: "durationMs", limit: 60000 },
]);

const result = queue.step(cycle, nowMs, grant => {
  const quote = quoteFor(grant.request);
  const decision = budget.reserve(grant, quote, nowMs, currentAuthority(grant.request));
  return decision.status === "reserved";
});
```

Use the host's authenticated scope, holder, instance and account in `currentAuthority`. Check the backend's current enforcement capability before supplying `enforced`. Never derive these facts from an agent message. The account name is an opaque identifier. Keep credentials out of the database.

Supply the maximum possible charge for each hard measure in `quote.ceiling`. A separate `quote.estimate` records an expected value. Money uses integer millionths of one currency per account. All quantities are nonnegative safe integers.

A successful reservation writes the grant, resource occupancy, queue cursor and budget hold in one transaction. A false callback or an outer rollback discards them together. A duplicate reservation produces `duplicate` and no new authority. The same grant ID cannot bind another account or a different quote.

## Check the three policies separately

| Mode | Admission rule |
| --- | --- |
| `hard` | The recorded charges, outstanding ceilings and new ceiling must fit. Missing ceilings or missing endpoint enforcement block work. One launch consumes one claim. Context size is checked separately for each call. |
| `warn` | The decision reports a limit or unknown usage in `warnings`. A warning alone leaves dispatch enabled. The forecast uses each pending estimate or its ceiling if no estimate exists. |
| `spend` | Applies to `costMicros`. The host provides `spend.costMicros` and `spend.validUntilMs` for this account. Reaching the limit blocks new work. Absent or stale measurements block work. Concurrent pending requests can still exceed an external spend limit. |

Metrics are `launches`, `requests`, `tokens`, `turns`, `costMicros`, `durationMs` and `contextTokens`. Omit a metric to leave it unconstrained. Zero is a real limit. Normalize any upstream convention for unlimited capacity before creating the rules. Multiple rules apply together. For a concurrency fallback after a shared time allowance runs out, change the queue's capacity using `configure`. Preserve existing grants during the change.

A positive `windowMs` defines a rolling interval ending at the host's current time. A charge at exactly the left boundary has expired. Without a window the measurement accumulates for the life of that authority. The context and external spend policies have no local window.

## Claim and record usage

1. Wait for the outermost commit. Claim the queue grant with the current identity.
2. Immediately before the effect, call `budget.claim(grant, nowMs, identity)`. Only the first successful claim authorizes the call. On refusal, retain any uncertain work. If you can prove nonexecution and exclude any later start, record `"not-started"` with both stores.
3. Enforce the reserved ceilings in the actual executor. Without this capability, use a warning or the provider's spend check. A SQLite reservation cannot cap a remote provider by itself.
4. Call `budget.observe(grant, { requests: 1, tokens: 408 }, nowMs, identity)` with final measured amounts. Report delayed charges such as `{ costMicros: 500 }` separately. A duplicate amount has no effect. A conflicting final amount raises an error. The immutable record retains a real overrun and blocks further hard reservations on that measure.
5. If a response is lost, record `"unknown"` and reconcile the original grant. Unreported amounts retain their reservations across restarts and window changes. Do not release a budget hold merely because a process exited, a lease expired or a task reported success. Record physical release with the allocator independently.

Use the same monotonic clock for all writers. Launch windows count the claim time. Other rolling windows count the first trusted receipt of each measured amount. A delayed report therefore holds capacity conservatively. Use `lookup(grantId)` to retrieve the original quote, claim and charge times. `read(nowMs)` reports measured charges, holds, estimates, projections, unresolved counts and any breach per rule. Keep missing usage distinct from zero. The reference store scans the account's retained records and does not implement cross-database settlement.

The separation of host time, externally reported spend and hard reservations follows the [frozen Coder usage cases](../architecture/coordination/coverage/hosted.md#L15-L17). See [Agent Time measurement](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/docs/coder-agents/licensing-usage.md#L17-L35) and [gateway enforcement](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/docs/coder-agents/platform-controls/spend-management.md#L29-L33). The host resolves entitlements, organization, group overrides, billing periods and authoritative measurements. This API neither transfers past charges nor substitutes zero when a measurement is unavailable.
