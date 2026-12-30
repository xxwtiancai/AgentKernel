# T3 Code parent completion planner

This G6b integration transfers the completion planning decision from [T3 Code's Orchestrator](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/Orchestrator.ts#L18675-L18854) to the installed `planCompletion` export. It is separate from [continuation receiver validation](../local/README.md). The frozen host is `d162d2b47b5fcc405cb5aea78ade8af5dca27faf` under [the T3 MIT license](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/LICENSE). Preserve the notice with patched host sources. The public kernel carries attribution and license text in [cohort.js](../../../packages/core/cohort.js).

## Control boundary

Install the pinned scheduler tarball in a private `ak-consumer` directory beside `Orchestrator.ts`. Run [apply.mjs](apply.mjs) from that source directory in a disposable pinned checkout. It verifies the source hash, copies [the adapter](adapter.mjs) and [its types](adapter.d.mts), and wires all four callers. Tests and observation changes stay outside the production patch. The [workflow](../../../.github/workflows/t3-cohort.yml) retains `cohort.patch` before it inserts counters or the test-only batch injection.

The host still owns authorization, the parent lock, projection overlays, text, message allocation, event writes, offers, provider execution and checkpoints. It materializes one result per invocation. Only the selected planner may choose reserve, merge and reoffer, merge into a queued message, delay or suppress. A trusted T3 controller holding its own continuation queue and an authenticated thread ID can select a mode before the next command.

```ts
import { switchCohort } from "./ak-consumer/adapter.mjs";

const shadow = switchCohort(requests, parentThreadId, 0, "shadow", observe);
const active = switchCohort(requests, parentThreadId, shadow, "kernel", observe);
const back = switchCohort(requests, parentThreadId, active, "native");
```

These are separate host actions. Keep the returned generation for the next switch. Scope the queue to its runtime. The default is native. The independent dispatch and receiver paths stay with T3. The optional observer receives a frozen fact set, the kernel choice and the comparison after the single host materialization. It must not write business state.

Under the parent lock, the [same-command overlay](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/Orchestrator.ts#L5137-L5154) records each event ID after applying that event. The snapshot includes the original pending order and the applied order. A direct command without overlay support exposes any pending events as unapplied. The independent finalizer has no command buffer. Incomplete evidence or a stale binding rejects kernel planning before it can allocate a new message. In shadow mode T3 retains the original outcome and the comparison reports disagreement. An operation already admitted can finish through T3. A new runtime must restore its own authorized configuration. The switch alone cannot fence a second independent server.

## Evidence boundary

The workflow reuses the [G6a host and consumer setup](../preflight/continuation/README.md). After the unchanged stock and measured baseline trials it runs the following paired input with native planning, shadow comparison, kernel planning and a switch back to native. Each trial uses a fresh host test process and SQLite database.

1. Register five remote task records using T3's actual parent commands. The test-only [input injector](instrument.mjs) calls the production completion handler for a second registered child in the first handler's still-open command buffer. The second plan must see the first pending task and run. Both IDs must appear in one queued parent message with one generation.
2. Finish a third child. Check that the initial message is extended in place and retains its ID. Finish a settled-only child while the parent is live. It must not wake the parent.
3. Transition the queued wake to starting using T3's projection service. A fifth completion must remain pending. Read back the original message and all five task records. Compare dispatches, offers, received continuations, changes, outbox state, attempts and allocation counts.
4. In a separate kernel trial remove one applied event ID from the observation. Require command failure and no committed child results, parent delivery or new mailbox entry. The [judge](judge.mjs) has its own damaged traces.

The harness supplies linked-worker results and the started-run transition. The host performs the actual planning, overlay, event commit and mailbox dispatch. These observations cannot establish a remote worker run, model delivery, a physical device, cross-process handback, all HT13 cancellation paths or L2 replacement.
