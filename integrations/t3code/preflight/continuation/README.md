# T3 Code completion receiver

G6a follows the [existing TC07 producer](../README.md) through T3's
continuation service and the parent mailbox. The [Actions job](../../../../.github/workflows/t3-continuation.yml)
uses the same pinned T3 source, package digest, server dependencies,
unmodified upstream control and native input as the producer comparison.

## What crosses the boundary

The original [test layer](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/testkit/ProviderReplayHarness.ts#L349-L356)
installs a real continuation queue. Its [core runtime](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/runtimeLayer.ts#L415-L430)
runs the continuation worker even when the separate EffectWorker daemon
is disabled. This leaves the original parent active. The completion
must arrive as one queued follow-up. No provider may start.

Both measured runs send the original wake-policy command. The
[receiver probes](instrument.mjs) count the request that reaches
[ProviderContinuationService](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/ProviderContinuationService.ts#L169-L227)
and the resulting message dispatch at ThreadManagementService.
The test waits for the native queue's settlement signal before reading the
joined message and run rows in the host's in-memory SQLite database.
It compares the original parent, provider thread, task, generation and
message ID within each trial. The trace stores the match result without
exporting generated IDs. The shadow reads only the same immutable facts
as the producer observer.

The [judge](judge.mjs) checks corruption controls before the host runs.
It requires one offer, one consumption, one dispatch, one queued run
and one parent message. It compares SQL change counts, outbox activity,
allocation and binding across the two passes. The native behavior already
covers this case, so A1 equals A0. This observation replaces no code.

The evidence ends at the parent mailbox. The upstream fixture supplies
the child completion and a test registry. The test does not open a provider
session, acknowledge delivery to a model, or verify a desktop or paired
device. HT13 siblings, live provider execution, U01 and L2 remain separate.
