# T3 Code effect execution preflight

The [first preflight](../README.md) observes a completion command with its
background worker disabled. This independent HT03 and HT14 case runs an
actual queued message edit through the original EffectWorker. It observes
a local filesystem effect in a temporary T3 directory.

## Frozen input

The [original T3 test](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/runtimeLayer.test.ts#L767-L904)
creates a completed message and a queued message. Both reference one
attachment. Only the queued message references the second file. The edit
removes both references from the queued message. The first file must
survive with its original bytes. The second file must disappear.

The [pinned host](https://github.com/pingdotgg/t3code/tree/d162d2b47b5fcc405cb5aea78ade8af5dca27faf)
retains its [MIT notice](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/LICENSE).
The [workflow](../../../../.github/workflows/t3-preflight.yml) installs
the original server workspace with its lockfile in an isolated Linux job.
The [runner](run.sh) checks the source digests and uses a separate home
and test process for each pass. The full server and provider clients stay
outside the SDK.

1. A0 runs the upstream no-fork case unchanged. The native behavior
   meets the requested operation, so A1 has no additional production cost
   for this case.
2. The measured native run adds [observation points](instrument.mjs)
   to a temporary copy. It records event ID allocations, SQLite changes,
   message and run counts, outbox transitions, worker claims, executor calls,
   and each attachment removal request. Separate Node processes read both
   files before and after execution. A second drain must return zero.
3. The shadow enables the [installed observer](observer.mjs) once the
   [native executor](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/EffectWorker.ts#L718-L742)
   has read the existing reference set. The observer receives immutable IDs
   and reference flags. It evaluates one readiness hold per file. Native
   code retains the actual selection, filesystem access and settlement.
   The [judge](judge.mjs) requires the same native effects on both sides.
   It checks corruption controls before the first host pass.

Inspect `native.json`, `shadow.json`, `controls.json` and `verdict.json` in
the workflow artifact. The time records include the test runner and
observer processes. They cannot establish a speedup.

## Evidence limits

The case exercises the TC03 and TC06 outbox and worker boundaries for
the housekeeping lane. The upstream runtime test uses in-memory SQLite
and test services for unrelated providers and devices. The exercised
attachment removal uses T3's resource cleanup service and the real
filesystem. The fixture files belong to the temporary test run.

The earlier TC07 completion command, provider startup, model calls,
paired devices, restricted credentials, the desktop runtime and actual
remote delivery require separate observations. This case cannot establish
complete G6a coverage, control of the decision, shutdown of the native
scheduler, an L2 rollback, or a cost reduction.
