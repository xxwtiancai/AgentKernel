# Orca native readiness preflight

G6a checks the first Orca decision in the [pinned 1.4.214 source](https://github.com/stablyai/orca/tree/8a238481be32889e88b0c8c1abe4bb4049069fea).
The observation point is the native orchestration database. Orca creates the schema, writes tasks and gates, settles dependencies, delivers crew invalidations and decides whether to create a Dispatch.
The shadow receives a copy of the observations collected on both sides. It has no database handle.

## Fixed comparison

The native A0 operation is sufficient for the selected OR01, OR02 and OR04 cases.
A1 uses the same code with zero extra production lines for this subset.
The full B4 cost comparison stays open. The observer cannot claim a deletion, a takeover or a saving.
The [complete cost list](../../../docs/architecture/coordination/evidence/comparisons.md) still applies.

Both runs start from copies of one closed, file-backed Orca database.
The fixture uses three tasks, two dependencies, one decision gate and a progress message.
It rejects a cross-Run dependency while preparing the seed.
Each trace refuses an early dispatch, completes the tests, varies the order of the last dependency and first answer, replays the answer twice, rejects a conflict and claims one Dispatch.
The only kernel call is `decidePart` for readiness before the final claim.
The native Task status remains absent from the kernel input. The dependencies and gate are present.
The final claim records the assignee in SQLite. The fixture starts no terminal or model.

A second, read-only SQLite connection records the same projections on each side.
The collector reads the connection's change count and last insert ID around every shadow call.
It also counts Orca's six-byte random ID allocations, crew notifications and attempts to open TCP connections or call fetch.
The runner denies child processes. The observer never calls a mailbox API.
The grader compares task, gate, mailbox, dispatch and counter values after each operation.
Native ID values and wall-clock timestamps are excluded from comparison.
The checks cover this database path only. Native CLI transport, actual worker launch, terminal I/O, SSH, peer servers and mobile clients still need separate observations.

## Reproduction

Use the repository's Native host preflight workflow in GitHub Actions.
The job provides a clean `HOST_SRC`, a verified G1 `KERNEL_TGZ` and an empty `OUT`.
From the repository root the entry is `bash integrations/orca/preflight/run.sh`.
The script checks the host commit and builds the upstream `OrchestrationDb` entry without patching it.
It uses the upstream process-host workspace source and two packages from Orca's lock, esbuild for Linux x64 and Zod.
The runner verifies package integrity against that lock and [Node 24.16.0 against its release digest](https://nodejs.org/dist/v24.16.0/SHASUMS256.txt).
The upstream [MIT license](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/LICENSE) remains in the host checkout.
No upstream bundle ships in the SDK.

The output includes source and build digests, the esbuild input manifest, native and shadow traces, Node and SQLite versions, process peak RSS and operation times.
The grader checks the native sequence, proves that it detects eight corruptions and records the native digest before the shadow runs.
A missing build, trace, control or observation fails the job. Timings are diagnostic only.
Rollback of this observation uses the unchanged native operation without loading the SDK.
G6c requires the matching original build, preserved task and Dispatch identities, pending work and a fenced transfer before a rollback can count.

## Remaining authority checks

The [Orca inventory](../../../docs/architecture/coordination/coverage/orca.md#replacement) owns the complete list.

| Responsibility | Native decision and remaining proof |
| --- | --- |
| K01 | OR01 and OR04 check creation and claim. OR03, OR05, OR07 and OR13 still need authenticated native entry observations. |
| K02 | OR01 and OR02 check the last dependency and gate. OR05, OR08 and OR10 still need reattempt, handoff and settlement cases. |
| K03 | OR03, OR07, OR09 and OR11 require the complete competing set and ordering. |
| K04 | OR03 through OR06 and OR11 through OR13 retain native conditional claims, process ownership and resource checks. |
| K05 | OR02 and the progress message cover gate isolation. OR07 through OR09 and OR11 need real routing, consumption and wake checks. |
| K06 | OR10 and OR11 need actual local and remote report provenance and correction evidence. |
| K07 | OR05, OR06, OR09, OR11 and OR13 need retry, timer and restart evidence. |
| K08 | OR08, OR11 and OR12 need live stop, release and migration evidence. |

U01 remains open for restricted users, plugins, paired devices and remote terminals. This run cannot establish full E3 host coverage or E4 collaboration.
