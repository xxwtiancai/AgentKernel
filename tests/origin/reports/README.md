# G2a report admission and settlement

The [contract workflow](../../../.github/workflows/coordination.yml)
runs the [origin check](../../../docs/roadmap/test-spec-agentkernel-v2.md#origin-check)
against the installed archive on Node 24.14.0. It copies the
[host adapter](../../../integrations/paseo/managed/reports.mjs) beside the
consumer. The test supplies authenticated inputs and artifact bytes.
Only the separate Paseo runs can prove their origin.

## What is reused

Routes A and B share the [Orca admission rule](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/workers/reports/worker-report-admission.ts#L28-L53)
and [dispatch state type](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/worker-dispatch/worker-dispatch-state.ts#L2-L11)
under the [Orca MIT license](../ORCA-LICENSE.txt). The test verifies the
function bytes against the [registered digest](../../../docs/architecture/coordination/evidence/source-reuse.tsv).
Only the type declarations accompany the original function. Node removes
those at load time. The terminal constants, exception wrapper and database
imports remain upstream. Recheck the dispatch states and call conditions on
each upgrade. The original [replacement process case](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/rpc/methods/orchestration/messaging/reminted-worker-report.test.ts#L90-L125)
supplies the behavior for the isolated process-identity check. The original
RPC suite and upstream database are outside this comparison.

An admission of `null` means this function found no process or stop refusal.
It has no input for an artifact digest, accepted message, previous settlement
or delegation reassignment. Its caller must supply those checks. It cannot
establish the number of native Orca transactions or the cost of equivalent
settlement. The run makes no claim about those unknowns or a winning route.

## How to read the trace

The judge runs on independent controls first. Each of the three cases
starts with two tasks on one provider thread and a dependent task. The
second task reports first. Two SQLite connections in separate threads read
the same revision before the controller releases the handoff and report in
each order. The third case stops the first task before the late report.

Route C uses the actual SQLite store. Each input runs first with
`PRAGMA query_only=ON`. A report preview returns only its expected revision
and outcome. The writer repeats authorization and settlement on the current
revision. For owner commands the observation uses the public pure decision
function. The read-only observation covers decisions after initialization.
Schema setup, message reservations and tool binding belong to the writer.

`report-origin.jsonl` records committed revisions, changed rows per
connection, late-history rows, retained grants, blocked or ready successors,
results and recipients. A separate read-only connection checks the stored
domain and the immutable operation and tool mappings. The header fields
describe the serialized domain and host columns. The byte count covers the
domain blob only. Endpoint and instance projections are stored alongside
the graph. The fixture adds no queue, retry service or permanent shadow
state. The time and peak RSS file covers the entire test including workers,
negative cases and observation. It cannot measure an end-to-end advantage.
