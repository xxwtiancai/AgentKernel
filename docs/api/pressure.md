# Provider pressure

Use `createPressure`, `checkPressure`, and `updatePressure` from
`agentkernel-scheduler/v2` to pace starts for one provider account. Each
state is a JSON record. The caller supplies the clock, current quota
windows, and the number of starts under observation.

```js
import { createPressure, updatePressure, checkPressure } from "agentkernel-scheduler/v2";

const account = "team-a/login-7";
const ready = createPressure(account);
const delayed = updatePressure(ready, {
  account, sequence: 1, nowMs: 100, kind: "limited", recent: 5, untilMs: 1_000,
});
const facts = { account, nowMs: 1_000, recent: 2 };
const decision = checkPressure(delayed, facts);
if (decision.allowed) {
  const launched = updatePressure(delayed, { ...facts, kind: "launch", sequence: 2 });
  console.log(checkPressure(launched, { ...facts, nowMs: 1_001 }));
}
```

The first check allows a start. The second reports `cooldown` and
`retryAtMs` of 1,667. The time is the next opportunity to check the
provider. Other resource limits can still prevent a start.

## Authority and replay

Use a stable, opaque account ID that reflects the host's credential
sharing rules. Keep credentials out of this record. Authenticate the
account and model again after a slow checkout. A change of account
invalidates the previous selection.

Keep one state and one ordered stream of facts per account. Apply
events in sequence from 1 with a nondecreasing clock. An exact replay
of the last event returns the existing state. A gap, a conflict, or an
older event raises `RangeError`. The host must identify duplicate
provider receipts before assigning sequence numbers. Persist the state
and the processed receipt together under a revision check.

`checkPressure` reads a snapshot. It neither reserves capacity nor moves
a cursor. Check the latest facts again when consuming a permit. Commit
the launch event together with the start and resource charges. Discard
the proposed state on a failed commit. Retain separate hard limits on
capacity, tokens, and spend throughout recovery.

## Launch facts

Use nonnegative safe integers for counts, sequence numbers, and times in
milliseconds. Include the current `account`, `nowMs`, and `recent` in
every check. Count attempts in the starting phase in `recent`. Supply
the latest outstanding checkout grant time as `grantedAtMs` when choosing
a new grant. Omit that grant's own timestamp when checking its start.

`windows` lists the host's exhausted hard quota windows for this
account. Omit advisory warnings. Each entry names its `account`, `id`,
and `untilMs`. A null deadline blocks until the host supplies a fresh
snapshot. At the exact deadline the window expires. Pass the resolved
`model` for model-specific quotas. Explicit `modelIds` take precedence
over the T3 `seven_day_` model name convention. A missing model matches
only account-wide windows. Resolve or reject unknown models before
dispatch when a model limit is mandatory.

A negative decision identifies `account`, `clock`, `quota`,
`concurrency`, or `cooldown`. Use `retryAtMs` when present. A clock
older than the last committed event cannot open the window.

## Events

| Kind | Inputs and effect |
| --- | --- |
| `probe` | Limit a healthy account to one start under observation. |
| `limited` | Pass `recent` and an optional absolute `untilMs`. The default wait is 2,000 ms. Multiple reports within 30,000 ms can extend the deadline and reduce the limit at most once. |
| `quota-opened` | Clear a probe. During recovery retain the limit and ignore successes from starts before the opening. |
| `launch` | Include the latest launch facts. A blocked launch raises `RangeError`. A start in recovery spaces the next start by 2,000 ms divided by the limit, rounded up. |
| `success` | Provide the original `launchedAtMs`, `acceptedAtMs`, and the launch event's `sequence` as `launchSequence`. Wait at least 30,000 ms after acceptance without a refusal before reporting success. |

Only starts after the pressure deadline can expand the window without
order evidence. At the exact deadline, the state retains the sequence of
the start committed after the latest restriction. Report that sequence
once. An absent or older sequence leaves the limit unchanged. A new
restriction invalidates the start even when both timestamps are equal.
This distinguishes two orders that T3's timestamp comparison treats alike.

The first reduction subtracts the refused start and one foreground slot
from `recent`. The minimum is one and the maximum reduced limit is 23.
Each further reduction takes at least one slot away until the minimum.
One qualifying success adds one slot. Reaching 24 restores the healthy
phase, with no additional pressure limit.

The transition and model matching adapt T3 Code's
[pressure logic](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/DelegateLaunches.ts#L99-L139)
and [window scopes](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/packages/shared/src/usageLimits.ts#L41-L55).
The [implementation](../../packages/core/pressure.js) includes the MIT
license. The host owns provider error parsing, account equivalence,
and physical capacity. The package adds account, timestamp, sequence,
and observation checks around the pure transition.
