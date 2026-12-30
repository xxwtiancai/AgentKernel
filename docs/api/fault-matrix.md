# Recover actions at a process boundary

The [C04 workflow](../../.github/workflows/coordination-faults.yml)
installs the private archive in an empty Node 24.14.0 consumer. A sender
uses the [SQLite store](sqlite.md). A separate process owns the receiver
database and the crash barrier. Each trial has its own sender and
receiver files. The receiver records transport calls separately from
committed effects. The four actions share the existing
[start and delivery fixture](../../tests/store/crash-child.mjs).

| Operation | Observable result | Capability requirement |
| --- | --- | --- |
| Resume | The waiting attempt gets its answer under a new grant. Its result reaches the owner. | All four profiles |
| Cancel | An independent child exits on SIGTERM. The host retains the grant until exit evidence is available. The application posts a distinct exit notice. | All four profiles |
| Inspect | A lookup reads the original accepted start by ID. Only evidence for that original operation can settle it. | Lookup |
| Redeliver | The receiver already accepted a message. A retransmission uses the original key, identical intent and a new send generation. The first business write remains the only one. | Active deduplication window |

## Read the evidence

The [sender](../../tests/store/action-matrix-host.mjs) stops before
committing the action, after committing it, after claiming it, after the
receiver commits its observation, after the reply but before the result
commit, after that commit but before notification, or after notification
but before acknowledgment. The [observer](../../tests/store/action-matrix.mjs)
kills the sender at the selected barrier and checks the signal. The
matching control runs to completion. A cancellation audit note belongs
to the application. The SDK does not invent a worker result on exit.

For each action the observer attempts the four combinations of lookup
and deduplication support. Without lookup there is no inspection action
to kill. Without deduplication there is no authorized retransmission.
Those cases require a refusal with the original operation still
unresolved. They have no artificial fault entries.

The planned evidence covers 12 reachable action and capability pairs
times seven cuts times three repetitions, or 252 killed writers.
Add 36 matching controls and 12 capability refusals. The
[checker](../../tests/store/action-matrix-check.mjs) runs its corruption
tests first. It then expects all 300 rows and compares stable operation
IDs across matched controls and interruptions.

A stale empty page cannot provide a refusal. A missing receipt remains
unresolved until a live lookup or separate operator evidence can
identify the original effect. If the sender was killed at the pre-send
barrier, the test has stronger evidence. It can authorize a replacement
attempt after a refused resume, use a separate operator stop or read,
or retry a delivery inside the verified window. The operator paths are
explicit fixture interventions. They do not establish automatic retry
support for cancellation or inspection.

The artifact includes the archive digest, environment, control results,
per-trial JSON lines, timing and a compressed copy of both databases and
the observed kill records. A failed or incomplete matrix cannot establish
the stage exit. This covers deterministic local process faults. Remote
execution fences, a live provider, and multi-database coordination require
separate evidence.
