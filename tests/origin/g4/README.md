# G4 scheduling origins

This comparison isolates the selection and admission rules in [the G4 source check](../../../docs/roadmap/test-spec-agentkernel-v2.md#origin-check). A and B use the same task rows, start guard, authorization facts, conflict injection and SQLite recorder. These labels describe source choices. The cost experiment uses A0, A1 and B separately.

## Run in the isolated consumer

On the Node 24.14.0 Actions worker, copy this folder under `origin/` beside the frozen G1 `orca.mjs`, `ORCA-LICENSE.txt` and the G4 `t3-pressure.mjs`. Run in order.

```sh
node --test origin/g4/sources.test.mjs origin/g4/controls.test.mjs
node --test origin/g4/comparison.test.mjs
node origin/g4/observe.mjs A
node origin/g4/observe.mjs B
```

Save each JSON line separately. Each invocation runs one route in a new process. Elapsed time includes case copying, the SQLite fixture, queries and the judge. Process usage includes Node startup and module loading. These numbers do not measure host or end-to-end performance.

## Common inputs

Import `evaluate` and `pressureCase` from [cases.mjs](cases.mjs). Pass a synchronous `run({ policy, limits, jobs, steps })` to `evaluate`. It supplies fresh inputs without expected values and verifies the returned array. The separate pressure sequence uses `pressureCase.input` in order and compares the recovery limit after each event to `pressureCase.expected`, with null for a healthy account.

- Register jobs in array order before the first choice. Use one tenant and group by parent. Each job lists the exact integer units it needs in each pool.
- For each step first release the listed task IDs. A stale release has no effect. Apply the step's current `denied` task IDs, `blockedModels` and `waiting` checkouts. A named choice can only run that job.
- Select at most `budget` jobs, default one. A conflict rejects the selected reservation, rolls back the entire write and ends the step without moving the cursor. The next step has fresh authority.
- Return one `{ started, used }` per step. Read committed start IDs in order and occupancy by pool, including zero. The two continuously eligible groups each receive 100 single-unit turns.

## Source and adaptation

| Unit | Frozen source | What the fixture retains |
| --- | --- | --- |
| Both routes | [Orca claimTaskForStart](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/tasks/task-start-claim.ts#L21-L138), [active caller](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/worker-dispatch/worker-dispatch-start.ts#L140-L154) | [orca.mts](orca.mts) retains the exact start guard and helper bodies from line 21 to the end, plus the remote retry predicate. The fixture supplies local task facts and projects refusals to RangeError. The stopped-worker retry uses the [prior failure count from the upstream test](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/worker-dispatch/worker-terminal-recovery.test.ts#L37-L65). |
| A | [Orca G1 tasks](../orca.mjs) | The supplement adds one parent rotation, a full-pool FIFO or strict priority choice, a pool intersection and one pressure recovery window. Orca's retired bulk dispatcher is excluded. |
| B | [T3 modelBlocked and nextJob](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/DelegateLaunches.ts#L313-L348), [window matching](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/packages/shared/src/usageLimits.ts#L41-L55) | [t3.mts](t3.mts) retains the functions. Parent turns advance after the transaction commits. FIFO and strict priority use one head per candidate with the business rank as its turn. Recovery uses the [same frozen transition](../t3-pressure.mjs) as the SDK comparison. |
| B | [T3 give](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/workflows/WorkflowStore.ts#L772-L851) | The unchanged calculation at lines 784–842 sees one returning group per candidate, with one row per requested unit. This applies T3's all-or-none resume rule to new bundles. SQLite replaces the Effect query boundary. [Two upstream pool cases](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/workflows/WorkflowStore.test.ts#L1011-L1047) check partial grants and the lowest incumbent limit. |

See the [frozen source inventory](../../../docs/architecture/coordination/evidence/source-reuse.tsv), [Orca MIT license](../ORCA-LICENSE.txt) and [T3 MIT license](T3-LICENSE.txt). The source test checks exact ranges and common inputs before loading the reference implementations. Recheck upstream callers, row shapes and isolated tests on upgrade.

Both routes use Node built-ins, a local task map, a dispatch table and a permit table. A maintains a parent list. B maintains parent turns and a sequence and expands occupied units on each comparison. Each route holds one queue and one policy decision point. Neither fixture persists its rotation for restart. Neither executes the original host, remote placement, an external worker or a second competing process. The results can support E1 selection and refusal checks only. Separate C03 competition, lease recovery, C06 host takeover and maintenance trials remain necessary.

Route C runs `node origin/g4/observe.mjs C` in the same installed consumer. It passes the shared allocation grant to the existing graph's host admission entry. It records the proposed start in the reservation transaction. A refused write rolls back both the recording and allocation, discards the proposed graph and preserves the cycle cursor. The graph is process-local in this comparison. The separate file-backed competing-process tests cover the allocator's persistent grants. Neither test establishes a full host replacement.
