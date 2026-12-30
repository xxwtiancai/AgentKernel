# Switch Orca's fresh worker admission

The [G6b Orca entry](../../../docs/roadmap/agentkernel-v2-capabilities.md#L369) uses [Orca 8a238481](https://github.com/stablyai/orca/tree/8a238481be32889e88b0c8c1abe4bb4049069fea) and the [pinned private package](../../../.github/workflows/orca-claim.yml). [claim.patch](claim.patch) wires both callers of `claimTaskForStart`. The host still owns access checks, the write transaction, slot and worker identity, creator depth, mutation receipts, retry eligibility, placement and report settlement. The [upstream MIT notice](../../../licenses/orca-MIT.txt) applies to the patch.

## Scope and activation

Apply the patch to that checkout. Copy [claim.ts](claim.ts) into `src/main/runtime/orchestration/db/tasks/agentkernel-claim.ts`. Use a trusted session coordinator for the selected Run. Pass the host's authenticated session identity and current generation independently of any task, mail or model payload.

```ts
import { decidePart } from "agentkernel-scheduler/v2";
import { changeClaimPolicy } from "./tasks/agentkernel-claim";

const owner = { runId: run.id, actor: session.orcaSessionId, generation: run.consumer_generation };
let revision = changeClaimPolicy(db, owner, 0, { version: 1, mode: "shadow", decide: decidePart });
revision = changeClaimPolicy(db, owner, revision, { version: 1, mode: "managed", decide: decidePart });
revision = changeClaimPolicy(db, owner, revision, null);
```

The switch is local to a serving database object. Apply it before opening the Run to work. Reinstall it on restart. The supervisor must exclude any unconfigured writer for that Run. A change during a write transaction or at an unexpected policy revision fails. The managed route rechecks the Run owner and generation inside each claim. An unverified creator cannot obtain a managed claim. Same-key placement retries reuse the existing reservation after the owner check. Native retry rules still decide whether a failed attempt can be retried.

Shadow only observes inputs already at the claim. It skips tasks with unobserved dependency states. It cannot change decisions. Managed admission projects the gate IDs and lifecycle holds, reads dependency rows inside the claim and refuses missing or cross-Run prerequisites. Only an explicit `ready` lets the native write continue. Disabling leaves outstanding Dispatch and placement records in place. An unregistered Run keeps native admission.

## Local terminal reports

Apply [report.patch](report.patch) independently and copy [report.ts](report.ts) to `src/main/runtime/orchestration/db/dispatch-context/agentkernel-report.ts`. Give `registerReports(db, owner, assessReport)` the current Run owner and the installed `agentkernel-scheduler/v2` function. Register only Runs where the host can attest each terminal report. Use a null policy to return the Run to native handling. Configure the same policy on each writer after restart.

Set `startOptions.artifactSHA256` using the actual assigned bytes. At message ingress, insert the native `worker_done` and call `captureReport(db, message.id, source, artifact)` in one `commitMessageMutation` transaction. The trusted host supplies the sender's Dispatch, handle, pane, process incarnation and observed bytes. Never derive them from the worker's JSON. The added SQLite table retains this binding and a digest of the business result for each message. Keep the rows for the full replay horizon.

Native lifecycle reconciliation still checks the sender, Task and Dispatch. The new hook classifies ownership inside the settlement transaction. The Dispatch identifies the attempt, its terminal resource identifies the grant and its consumer generation fences reattachment. The hook reads the newest Dispatch for the Task and the original accepted worker report observation. Exact repeats preserve the original receipt. A superseded receipt remains readable as history. An unknown version leaves the Task unmodified. The [hosted workload](report-trace.mjs) exercises rollback, restart, supersession and conflicting results against the same unmodified native entry. The [grader](report-grade.mjs) checks the decisions against independent database reads. Terminal and chat attribution remain separate.

## Hosted comparison

[The isolated workflow](../../../.github/workflows/orca-claim.yml) uses the same real SQLite stores for every mode. It verifies upstream digests, builds with Orca's locked esbuild and Zod, then runs the observer controls before accepting the unmodified result. A separate [minimal reference](reference.patch) checks live prerequisites with Orca's own helper. This reference addresses only the changed-dependency workload. The fixture reopens a completed dependency through the real task status API. A dependent still marked ready must now wait. Raw local Dispatch and remote placement records come from an independent read-only connection.

[trace.mjs](trace.mjs) runs each case three times on fresh copies. It includes these checks.

- OR01, OR02 and OR05. Observe the gate and dependency refusals, a rollback after a successful readiness decision but failed creator check, one real local worker record and a remote placement. A late failure from the first send cannot revoke the second attempt.
- F12. Switch off with outstanding work. Reuse the original receipt, settle once, reject a later conflicting report and acknowledge an identical replay. In a separate transition inject a failed authority read during disable. The previous policy must still reject the wrong session. A separate SQLite reader verifies that the refused start left no Dispatch.
- F13. An independent process claims a local worker and a remote reservation. A separate SQLite reader observes both before SIGSTOP. Change the Run generation while the old process is stopped. A second local start must remain blocked. On SIGCONT the old writer must fail authority attachment inside Orca's own transaction. Only after verifying that no authority or effect exists can the host fail that start and retry it under the successor. The old process then submits both success and failure against its old Dispatch and a negative receipt against the earlier remote send. Check that the successor's Dispatch, placement and result survive. Compare the recorded attachment with the independent effects file. Run each late-report order three times across the two active modes.
- F14 and OR08. One transaction resolves the task gate, completes the dependency and posts a question behind ordinary mail. Compare disabled, shadow, readiness only, [mail only](../local/README.md) and both. Only the mailbox switch changes the first delivery. Shadow compares SQL preparation, write and host ID counts with the original.

The endpoint here is the native worker and placement database. This test does not send to another machine, execute a terminal, or issue a model request. The context-only direct Dispatch path, terminal-only creators, cross-machine receipts and whole-host cutover need separate tests. The comparison cannot establish B4 cost savings.
