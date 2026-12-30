# Migrate a SQLite host scope

Use the optional `agentkernel-scheduler/sqlite` entry with an existing
[host store](sqlite.md). An upgrade moves one host scope into format 3.
It keeps the domain and pending effects readable by the current driver
and requires a trusted watermark to reopen. The earlier format 1
(private) and format 2 (pooled) drivers reject this envelope.

Each cutover advances the generation and the graph revision. A rollback
returns the **current** state to the prior envelope. It never rewinds
the domain to its pre-upgrade contents. The rollback target is the
format 1 or 2 host reader that supports the v2 features in this release.
This is not a conversion from an unrelated v1 application schema.
The local single-writer team checkpoint is outside this API.

## Upgrade and reopen

Before changing versions, suspend new commands and claims. Reconcile
outstanding sends or explicitly transfer each unresolved operation to
one successor. Fence past workers, timers and external executors before
asserting `writersFenced`. This is evidence from the host. SQLite cannot
prove that a remote effect stopped or that another copy of a database
is inactive.

```js
import { backupStore, migrateStore, openStore } from "agentkernel-scheduler/sqlite";

const prior = backupStore(db, "build", hostFacts);
const current = migrateStore(db, {
  id: "build-upgrade-1", kind: "upgrade", expected: prior.watermark,
}, { ...hostFacts, writersFenced: true });
const running = openStore(db, "build", { watermark: current });
```

Use a dedicated committed connection outside any open transaction.
Supply verified `@host` facts for L2 and the generation being replaced.
For a shared pool, pass the original `pool` option alongside the
watermark. A migration preserves the connection between the domain and
the existing pool. It never releases or reacquires a grant.

Persist the returned mark independently of the backup. Refresh the mark
from the authoritative database whenever a commit changes either the
snapshot or late-report history. A late report can advance the evidence
without changing the graph revision. Supply that latest mark on each
reopen. Once the host accepts the cutover, supply its new generation on
every command and claim. Handles opened before cutover remain stale
even after rollback.

## Protect a live migrated writer

With a single writer, the supplied opening mark anchors the connection.
Before `apply`, `claim` or `recover`, the driver checks its last committed
snapshot and late-report history inside the SQLite write transaction.
The connection stores only a private revision and digest in a temporary
table. Rolling back a host transaction also rolls back that position.
An unexpected replacement, including a changed snapshot at the same
revision, raises a conflict. This adds a full snapshot and history check
to each migrated write. Formats 1 and 2 keep their original write path.

If other connections can advance the domain, supply a synchronous,
read-only `getWatermark` callback in addition to the initial mark.

```js
const writer = openStore(db, "build", {
  watermark: current,
  getWatermark: () => trustedPositions.get("build"),
});
```

The host owns `trustedPositions`. Maintain it outside the restore boundary.
Do not read the expected value from the database being checked. The
callback runs under the write lock, so use already available local facts.
Return the latest independently verified mark. Missing evidence blocks
writes. After each commit, advance the independent authority before
the next operation. With this callback, perform one store operation per
outer transaction. Reopen against fresh evidence when a peer appends
late history without advancing the graph revision.

A local handle cannot detect an unseen peer commit already erased by
a restore. Without independent current evidence, fence all other
writers and prohibit live database replacement. Revalidate ownership
at the external execution boundary before acting on a previous claim.

A repeated migration ID and command return the same committed watermark.
A changed request under the same operation ID or a stale expected mark
raises an error with code `conflict`. Read the authoritative position
before retrying. The old reader remains usable if the conversion fails
and the transaction rolls back.

## Roll back or restore

- For an in-place rollback, call `backupStore` with current host facts
  once the scope is fenced. Pass its mark in a fresh migration command
  with `kind: "rollback"`. Reopen with the original pool option if
  applicable. An unknown action, invalid snapshot, missing grant evidence
  or incompatible scope must be reconciled first.
- For recovery into an **empty, private** destination scope, pass
  `kind: "restore"`, the exported `image` and a separately retained
  `expected` watermark. A matching image advances into format 3.
  Reconcile interrupted effects with `recover` before resuming ordinary
  dispatch. Never use a watermark recovered solely from the backup to
  authorize that backup.
- A pooled export supports inspection and in-place migration.
  Restoring one member in isolation could double-spend a shared grant.
  Restore the complete physical database and reconcile **all** pool
  members with their independent evidence before authorizing writes.

The backup is sensitive. It contains the full application domain,
including message contents and late reports. Its digest checks identity
against an independent record. Store both under appropriate access
controls. The backup excludes disposable read models, application tables
and other scopes. Keep a full database backup for those resources.
