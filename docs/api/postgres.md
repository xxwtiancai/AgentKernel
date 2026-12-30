# Use a PostgreSQL store

Use `agentkernel-scheduler/postgres` with a dedicated PostgreSQL 17
session. The optional entry has no database client dependency. The host
controls authentication, connection setup, and shutdown.

## Connect a domain

Pass one connected, idle client per store. Its asynchronous
`query(sql, parameters)` must bind PostgreSQL parameters, return
`{ rows }`, and expose SQLSTATE in the error's `code` field.
Reserve a connection before opening a store. A pool that assigns a new
session to each query cannot preserve the transaction. Use a private
schema on the connection's search path. The account needs permission
to create and use the four `agentkernel_pg_*` tables.

```js
import { openPostgres } from "agentkernel-scheduler/postgres";

const store = await openPostgres(client, "reviews", {
  pool: { id: "local-cpu", capacity: 1 },
});
try {
  const before = await store.read();
  const decision = await store.apply(event, facts, before.graph.revision);
  if (decision.outcome === "applied") {
    for (const action of decision.actions) {
      const permit = await store.claim(action.id, await currentHostFacts());
      if (permit) await executeAndRecordReceipt(permit);
    }
  }
} finally {
  await store.close();
}
```

The host supplies a [versioned event and authorized facts](wire.md).
In this example, `currentHostFacts` reads current authority and target
instances. `executeAndRecordReceipt` checks the permit at the execution
boundary, performs the host operation, and records the actual receipt.

Do not use the client for other work until `close()` resolves. Opening
a store probes with a savepoint. An idle session returns SQLSTATE
`25P01` once. The server can log this expected error. An active session
retains its caller transaction and the store refuses the connection.
The store owns its transaction boundaries.

## Share one capacity limit

Omit `pool` for an independent domain. To share a physical limit, use the
same database, schema, pool ID, and capacity in every participating scope.
The store rejects attempts to change an existing scope's pool or an
existing pool's capacity. Scope and pool IDs must be nonempty PostgreSQL
text keys.

A dispatch locks its domain and its pool. The planner sees the smaller
of the host limit and the pool capacity left after other scopes' grants.
A conditional update checks the reservation again. The event journal,
snapshot, revision, grants, and outbox commit together. A report can
finish a task while its worker still holds the slot. Submit a release
only after verifying that the worker yielded its grant.

## Reconnect and recover

Use the asynchronous counterparts of the [SQLite domain operations](sqlite.md).
Only a committed claim permits execution. An absent claim leaves the
action unavailable to that caller. A revision conflict requires a fresh
read. Reuse the original command key when checking an uncertain commit.

After fencing a failed executor, connect a fresh session to the same
scope. Run `await store.recover(hostFacts)` and inspect
`await store.unresolved(hostFacts)`. Verify unknown deliveries with the
original recipient before recording their outcome. Read
`await store.history(hostFacts)` for verified late reports on stopped
attempts. `close()` drains queued operations and releases the client
for the host to close or return to its pool.

The first verified late report reserves its command key within the
scope, namespace, and actor. Replaying it returns `stale`. A different
payload with that key returns `conflict`, even if its grant belongs
to another active task. Neither operation advances the graph. Opening
an older database adds a nullable command key column and indexes the
scope's existing late reports. The original evidence stays intact.
Fence older writers before upgrading. They cannot enforce this rule.

The reference driver covers one shared pool. Its revision journal
records accepted commands and claims. Backups, snapshot migration,
lease expiry, and multi-resource scheduling require separate procedures.
