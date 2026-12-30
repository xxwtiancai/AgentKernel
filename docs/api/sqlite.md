# Recover a local team

Use Node 24.14.0 for this preview. The optional `agentkernel-scheduler/sqlite`
entry uses the built-in SQLite module. The in-memory entry still works on Node 18.
The [G1R run](https://github.com/xxwtiancai/AgentKernel/actions/runs/52794079871)
contains the private tarball. Compare its SHA-256 with the [storage check](../architecture/coordination/evidence/v2/bffb423/24.14.0/SHA256SUMS)
before installing.

## Reopen the same operation

Choose a private local directory. Use a separate database file for each
running team. The driver keeps an exclusive writer lock. It uses a rollback
journal and full synchronization. Do not use network storage or share
a file with another application.

```js
import { createTeam } from "agentkernel-scheduler/v2";
import { sqlite } from "agentkernel-scheduler/sqlite";

const open = () => createTeam({
  scope: "export",
  agents: { trim: input => input.trim() },
  store: sqlite("review.sqlite"),
});
const team = open();
const job = await team.delegate({ key: "patch-1", to: "trim", input: " fix " });
await job.result();
team.close();

const restored = open();
console.log(await restored.handle(job.id).result());
restored.close();
```

Reopen with the same members, role types and session identities. Carry a
stable key across retries. An equal submission returns the same handle.
A different payload conflicts. When a caller exits before receiving the
handle and has no key, use `list()` to inspect the scope before resubmitting.

A parked step can resume with its recorded question ID, local answer
name and attempt. The resumed turn receives a different grant. A regular
callback cannot restore its local variables. If the process died after
claiming work, `result()` reports `uncertain`. Check the original operation
with the authorized receiver. Use `reconcile` only after verifying its
actual result or stop. The [process tests](../../tests/store/team.test.mjs)
show the required evidence. Progress readers and original Error objects
live in the current process only. Finish running callbacks before closing.

## Participate in a host transaction

Call `openStore(connection, scope)` with an existing synchronous SQLite
connection, or supply a local file path to let the store open one. A host
store and a team checkpoint cannot own the same scope. Map trusted host
events and facts to the [versioned contract](../../packages/agentkernel/domain.d.ts).
The host owns authentication, target identities, hard constraints and
the transaction that commits business state.

1. Call `apply(event, facts, expectedRevision)` inside the transaction.
   Roll back on a conflict. A successful inner savepoint leaves the
   outer transaction open. Do not perform I/O from a transaction callback.
2. After the outermost commit, use `claim(actionId, facts)`. Only the
   caller that receives an action may execute it. Supply current permissions
   and the current target instance. Recheck them at the execution boundary.
3. Submit the actual receipt against the original action. Keep the attempt
   and grant for reports. Report release separately when the turn ends.
4. After fencing the previous executor, call `recover(hostFacts)`.
   Unclaimed work stays ready. Interrupted writes become unknown.
   Use `unresolved(hostFacts)` to list operations that need evidence.
   A missing response or empty lookup never proves the receiver did nothing.
5. Inspect `history(hostFacts)` for late reports on stopped attempts.
   Stopping suppresses pending result notifications and preserves the result.

The [host examples](../../tests/store/host.test.mjs) cover release, handoff
and the two database ownership modes. These checks do not establish
distributed locks, backup rollback safety or remote exactly-once execution.

## Share a fixed capacity across host scopes

Use the same local database file, pool ID and capacity for every scope
competing for the same slots. Each scope can have its own connection
and process.

```js
import { openStore } from "agentkernel-scheduler/sqlite";

const options = { pool: { id: "local-workers", capacity: 1 } };
const edits = openStore("work.sqlite", "edits", options);
const reviews = openStore("work.sqlite", "reviews", options);
```

Pass the current host limit in `facts.capacity` on each tick. A grant
uses a slot when the decision commits, before its action is claimed.
The pool also counts grants held by other scopes. A host rollback
reverts both the decision and its reservation. An unknown outcome
holds the slot. Confirm the worker exited before releasing its grant.
Use a new tick ID after a slot becomes available. Replaying an old tick
returns its original decision.

Choose the pool when creating the scope. Its ID and nonnegative integer
capacity must match on reopen. Pooled scopes use snapshot format 2 so an
older driver refuses to write them. Calls without a pool retain format 1.
Existing scopes cannot change their pool in place. A zero capacity
prevents all new starts. This limit covers one SQLite database and
does not guarantee fair selection across domains.

## Keep a late report separate

A verified result received after a stop or from a superseded attempt
remains in the audit history.
It occupies its original command key. The same report stays stale after
reconnect. Reusing its ID in the same scope, namespace and actor with a
different payload is a conflict, even for a different task. The active
graph stays unchanged in both cases. Upgrade all writers before relying
on this check with a database created by an older driver.
