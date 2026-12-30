# T3 Code parent completion delivery

This L1 switch controls which delegated completion can enter a parent mailbox in a single T3 runtime. It targets [T3 Code d162d2b4](https://github.com/pingdotgg/t3code/tree/d162d2b47b5fcc405cb5aea78ade8af5dca27faf) under [its MIT license](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/LICENSE). Carry that notice with a patched T3 checkout. The SDK is the private Node archive from AgentKernel `53a482e`, version `0.2.0-g4.8`.

## Applying the switch

Install the verified tarball offline into a private `ak-consumer` directory beside [ProviderContinuationService.ts](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/ProviderContinuationService.ts#L169-L227). In that source directory run [apply.mjs](apply.mjs) by its absolute path. It requires the exact receiver digest. Keep [route.mjs](route.mjs) and [its declaration](route.d.mts) together in the consumer. The installer copies them and patches the normal and retry paths. The separate [instrumentation](instrument.mjs) is only for measurement.

The default mode is `native` with epoch zero. A trusted host control holding the actual Effect continuation queue and parent thread ID can opt in after checking the operator's authority.

```ts
import { switchCompletion } from "./ak-consumer/route.mjs";

const shadow = switchCompletion(requests, parentThreadId, 0, "shadow");
const enabled = switchCompletion(requests, parentThreadId, shadow, "managed");
const restored = switchCompletion(requests, parentThreadId, enabled, "native");
```

The calls illustrate three separate operator actions. Keep each returned epoch for the next change. An unchanged mode is idempotent at its current epoch. A stale control fails with code `stale`. Never derive a switch from a message, task result or model request. The queue object scopes controls to its own runtime. The map is process-local. On a fresh runtime the host must reapply its authorized choices before admitting new work. Multiple independent writers require persistent ownership and fencing beyond this patch.

The native and shadow paths keep the stock decision. The shadow compares the same projected facts without allocating an ID, querying the host again or dispatching. The managed branch uses the public `decidePart` capability match to bind the parent run, thread, generation and reserved message ID to the live delivery. It uses the delivery rule to avoid a second write when the message has arrived. The host still identifies an undelivered mailbox steer from its own projection. The native eligibility function is never called in the managed path.

A mode change invalidates the old ticket even if the previous mode returns. The same native request is offered again if ownership changes before allocation or before dispatch. A switch during allocation can leave an unused command ID. An accepted dispatch drains through the same T3 executor and storage. No competing worker consumes the queue. The host owns archive and deletion checks, retry delays, the parent batch contents, transaction, provider policy and UI. To remove the patch, switch to native, wait for the existing queue to settle and restore the unmodified receiver and build. Do not remove the SDK while a patched receiver can still load.

## Evidence

The [isolated workflow](../../../.github/workflows/t3-local.yml) runs the original T3 test plus the [G6a native and shadow observations](../preflight/continuation/README.md) before applying the switch. It preserves the actual production receiver diff as `local.patch`. It runs each case in a fresh server test process, home and real SQLite database. The existing continuation worker processes the actual parent delivery. T3's test supplies the child completion and disables the model worker. There is no provider call.

The [observer](judge.mjs) checks one command allocation, one actual message dispatch, one queued run, one committed message, matched binding and unchanged unrelated counters. It compares off, shadow, managed, disabled, ownership loss before command allocation, and disable while dispatch is in progress. Every case submits a mismatched generation and the already dispatched notification through the real continuation queue. Neither may produce another command or parent message. The upstream stock and unchanged native snapshots remain available. Timings include the test runner. The extra queue offers in local cases are explicit stimuli and cannot be used to infer native latency savings.

The evidence ends at the parent mailbox for TC07. Production readiness still requires any other T3 entry, cross-process fence, durable configuration migration, provider receipt, question and concurrent dispatch combination to pass its own tests. No claim is made about HT04/HT13 in full, L2 migration, or B3 line savings.
