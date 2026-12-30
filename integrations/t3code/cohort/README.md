# T3 Code parent completion planner

This G6b integration transfers the completion planning decision from [T3 Code's Orchestrator](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/Orchestrator.ts#L18675-L18854) to the installed `planCompletion` export. It is separate from [continuation receiver validation](../local/README.md). The frozen host is `d162d2b47b5fcc405cb5aea78ade8af5dca27faf` under [the T3 MIT license](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/LICENSE). Preserve the notice with patched host sources. The public kernel carries attribution and license text in [cohort.js](../../../packages/core/cohort.js).

## Control boundary

Install the pinned scheduler tarball in a private `ak-consumer` directory beside `Orchestrator.ts`. Run [apply.mjs](apply.mjs) from that source directory in a disposable pinned checkout. It verifies the source hash, copies [the adapter](adapter.mjs) and [its types](adapter.d.mts), and wires all four callers. Tests and observation changes stay outside the production patch. The [workflow](../../../.github/workflows/t3-cohort.yml) retains `cohort.patch` before it inserts counters or the test-only batch injection.

The host still owns authorization, the parent lock, projection overlays, text, message allocation, event writes, offers, provider execution and checkpoints. It materializes one result per invocation. Only the selected planner may choose reserve, merge and reoffer, merge into a queued message, delay or suppress. A trusted T3 controller holding its own continuation queue and an authenticated thread ID can select a mode before the next command.

```ts
import { attachController, switchCohort } from "./ak-consumer/owner.mjs";

attachController(requests, db, parentThreadId, "delivery");
attachController(requests, db, parentThreadId, "dispatch");

const shadow = switchCohort(requests, parentThreadId, 0, "shadow", observe);
const active = switchCohort(requests, parentThreadId, shadow, "kernel", observe);
const back = switchCohort(requests, parentThreadId, active, "native");
const delegate = switchCohort(requests, parentThreadId, 0, "kernel", observe, "dispatch");
```

These are separate host actions. Keep the returned generation for the next switch. Scope the queue to its runtime. The default is native. The delivery setting also covers TC05 question wake eligibility. The dispatch setting changes only the delegated task's parent node and run binding. Receivers, execution and queue lifetime stay with T3. The optional observer receives a frozen fact set, the kernel choice and the comparison after the single host materialization. It must not write business state.

Under the parent lock, the [same-command overlay](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/Orchestrator.ts#L5137-L5154) records each event ID after applying that event. The snapshot includes the original pending order and the applied order. A direct command without overlay support exposes any pending events as unapplied. The independent finalizer has no command buffer. Incomplete evidence or a stale binding rejects kernel planning before it can allocate a new message. In shadow mode T3 retains the original outcome and the comparison reports disagreement. An operation already committed can finish through T3. The authority is stored in the host's SQLite database in `agentkernel_t3_owners`. Use a separate trusted `DatabaseSync` connection to the same file for switches. The table is created when the patched EventSink starts. Never give a client the database handle or accept its claimed generation as host evidence. Reattaching an existing scope requires its current, independently authorized stamp as the fifth argument to `attachController`. A failed compare-and-swap leaves the old control unchanged. Record the stamp from `currentClaim(requests, parentThreadId, role)` before a handback, switch both roles to native, and drain the original writer before reverting the patch. An unpatched second server cannot be fenced by this integration.

## Evidence boundary

The workflow reuses the [G6a host and consumer setup](../preflight/continuation/README.md). After the unchanged stock and measured baseline trials it runs the following paired input with native planning, shadow comparison, kernel planning and a switch back to native. Each trial uses a fresh host test process and SQLite database.

1. Register five remote task records using T3's actual parent commands. The test-only [input injector](instrument.mjs) calls the production completion handler for a second registered child in the first handler's still-open command buffer. The second plan must see the first pending task and run. Both IDs must appear in one queued parent message with one generation.
2. Finish a third child. Check that the initial message is extended in place and retains its ID. Finish a settled-only child while the parent is live. It must not wake the parent.
3. Transition the queued wake to starting using T3's projection service. A fifth completion must remain pending. Read back the original message and all five task records. Compare dispatches, offers, received continuations, changes, outbox state, attempts and allocation counts.
4. In a separate kernel trial remove one applied event ID from the observation. Require command failure and no committed child results, parent delivery or new mailbox entry. The [judge](judge.mjs) has its own damaged traces.

## Ownership tests

The original stock and measured G6a tests use the upstream in-memory layer. The additional planner and role cases use the same pinned T3 client and migrations with a separate file per trial. The [control](owner.mjs) persists a holder, generation and mode per thread and role. The command-local stamp follows the T3 Effect context to EventSink. Both command outcomes and the local finalizer check the recorded owner inside the same SQLite transaction as the business write.

- F12 changes mode after the real message ID allocation and before the result returns, then retries the same command under native ownership. Another run changes mode after commit and allows the existing continuation to drain.
- F13 pauses the actual planning process with SIGSTOP before the host commit. The [independent controller](revoke.mjs) checks the stopped process in Linux, transfers the persisted owner, verifies it is still stopped, then resumes it. Each of three trials requires an EventSink refusal, no leftover wake, one successful replacement and refusal of a late negative receipt.
- F14 uses T3's real delegated question reactor. An [explicit test stimulus](dual.inc) asks the production handler to start an independent child in the same command as the question. The two decisions share one EventSink transaction. Compare native, shadow, each single role, both roles and a late dispatch withdrawal that must roll the pair back. Read the pending question, queued parent message, child run, execution outbox and attempt counts. The new child reaches the host queue only. The EffectWorker and provider remain disabled.

The harness supplies linked-worker results and the started-run transition. The host performs the actual planning, overlay, event commit and mailbox dispatch. These observations cannot establish a remote worker run, model delivery, a physical device, two independent server instances, all HT13 cancellation paths or L2 replacement.

## Batch reports and role-specific counters

[The report adapter](reports.mjs) uses the installed `assessReport` on two real T3 entries. When the kernel controls delivery, an acceptance compares the persisted message with the live parent grant, provider thread, ordered task list and generation. A remote completion replay first checks the current control. It binds the original T3 command to the first reported child, its remote environment and thread, and the final parent update in that command. It then compares that receipt with the current projection. The equality check covers result, outcome, remote run, executed model and the stored stop flag. T3 separately owns the stop command itself. The command's response is available only for an identical replay on the same current batch. A changed result, another child, an extended batch, a cleared grant and a withdrawn writer must all refuse replay. The operation probes record no message text or credentials.

The `reports` trial repeats the actual command, changes its payload and task, merges another child, submits a T3 notification acceptance and transfers the controller. It checks that the three actual tasks were marked delivered. It requires the persistent sequence to stay still during every replay, including the rejected ones. This uses a host acceptance command without calling a model.

The F14 trials instrument [the Orchestrator's real allocator](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/packages/provider-core/src/server/IdAllocator.ts#L73-L201) and the native ID derivation methods. The trial separates calls for the incoming question and the independent dispatch, then compares both to the original. EventSink supplies the persistent global, parent and child sequence positions. A separate negative trial consumes a real message ID and discards it. It must be rejected even when all host writes, the other role and the sequence positions remain equal.
