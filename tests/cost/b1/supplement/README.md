# B1 second edition

[9a10040](https://github.com/xxwtiancai/AgentKernel/tree/9a10040c5d9e6c5515bd785fa19387a348af5690/tests/cost/b1) tested owner notifications. That result alone leaves reciprocal subscriptions unverified. Keep the original consumer files byte-for-byte intact.

## Extra acceptance checks

1. Reserve a turn while an owner is present and capacity is one. Before claim, remove the owner, withdraw the owner's authority or shrink capacity to zero. Use fresh copies for the three cases. No callback may run while blocked, including after reopen. Restore the original authority and capacity. The original action can run once.
2. For [R12](../../../../docs/roadmap/test-spec-agentkernel-v2.md#L42) give C the result queue. C delegates to B. Without subscriptions only C receives the result. A and B have reciprocal permission to observe and delegate. C cannot subscribe.
3. Register A as a subscriber to B, register B as a subscriber to A and replay the first registration. Reopen before dispatch. C delegates to B and receives its ordinary result. A must receive one separate notice through a real worker callback. Check the origin, task, attempt, outcome and original result ID against C's receipt. Across four ticks and repeated reopen, no extra callback or grant may remain. Repeat with A as worker and B as subscriber.

The registered profile uses continuous subscriptions for successful root jobs only, with one completion per notice. A1 persists the permissions' instance and generation bindings. It routes a copy with the original result ID through the existing v1 wake path. B can use its subscription batches. The external trace checks what each callback receives. It permits different storage representations. This profile gives no credit for cancellation subscriptions, multi-item batches or full roster migrations.

## Isolated reproduction

Use the original B1 workflow and pinned consumers. The following steps run only in GitHub Actions.

1. Copy `supplement/contract.mjs` to each consumer under `supplement/`. Before patching A1, run `await verifyOriginalGaps(open, dir)` from that module against the frozen native entry in a separate process. Use a fresh output directory. Each claim counterexample must record one erroneous execution. The v1 planner must reject the unsupported subscription command.
2. In the temporary native consumer root, run `git apply --check /absolute/path/to/supplement/native.patch`, then `git apply /absolute/path/to/supplement/native.patch`. The patch applies to `native/index.mjs`. Preserve a copy of the resulting file with the evidence.
3. In fresh processes for both installed arms, run the unchanged original suite plus `await verifySupplement(open, dir)` for every phase. The supplement uses distinct filenames, so it can share each phase directory with the original suite. Preserve the raw files and compare the full callback traces. Count files and timings only after the behavior checks pass.

Use the patched consumer for second-edition production cost. The frozen file has 123 nonblank production lines and the patched file has 162, before manifests or other configuration. Recount each installed entry with `awk 'NF && substr($1,1,2) != "//" {n++} END {print n}' native/index.mjs`. Include every arm-specific production file and setup change. Count the complete patched file once. Keep the patch, controls, measurements and test workload separate. The original edition retains its original denominator. Both results remain scoped to their verified profiles.
