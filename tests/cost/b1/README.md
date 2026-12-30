# B1 small project comparison

The [design](../../../docs/architecture/coordination/evidence/comparisons.md) freezes the scenarios. The [baseline table](../../../docs/architecture/coordination/evidence/baselines.md) pins the v1 runtime at `e9a985bcbb3a852ad900545e4b1bf1ae18300d3d`. The source of the host, the package and its manifest match the design revision `3efcb0d`.

## Arms

- A0 uses the unchanged v1 Scheduler and the SQLite example. It can run a callback and bind a reply to a question. The example lacks an artifact version check. A crossed artifact must fail the same check as it would for either adapter.
- A1 uses the installed v1 `agentkernel-scheduler/coordination`, async functions and Node's SQLite. It owns registration, validation, persistent claims, delayed retry, execution, recovery, closing and late evidence. The planner already owns turn admission. A second Scheduler in front of the planner would give two queues authority over one slot.
- B uses the same business callbacks and host inputs through the installed candidate. A clean consumer starts with no database or service in every arm.

The existing v1 planner is the reusable library alternative in A1. The root Scheduler has an in-memory queue. It cannot reconstruct a question or a claim after exit. The [other project inventory](../../../docs/roadmap/agentkernel-v2-projects.md) lists P48 for fairness, P52 for checkpoints and P58 for durable results. Those observations do not establish full B1 equivalence. A cheaper eligible native implementation takes precedence if it passes the same contract. Do not claim that A1 is a global minimum.

## Consumer contract

The application owns the database file, the authenticated actor, the current target states and the business functions. Each adapter exports `open(file, { scope, context, execute })`. The driver uses the [existing public vocabulary](https://github.com/xxwtiancai/AgentKernel/blob/e9a985bcbb3a852ad900545e4b1bf1ae18300d3d/packages/agentkernel/coordination.d.ts). Internal IDs are opaque. Context supplies capacity, clock, target capabilities, eligible identities and the list of allowed owners. Context does not sort work or inspect dependencies.

- `send(actor, id, fact)` accepts a single authenticated input synchronously. Use the original ID to repeat an input. Reject invalid commands by throwing. Store a delayed retry's absolute `at` time with its task. The host supplies the clock.
- `read()` returns tasks, attempts, mail and pending actions. An independent reviewer can retrieve a stopped attempt's late report via `late`. A root input and a reply body encode JSON with `text` and `artifact`. The artifact binds a reply to its reviewed version. The planner still has to check task, attempt, sender, recipient and question.
- `await run(actionId)` executes an already authorized action once. It returns false if the consumer can no longer claim the action. A successful call invokes `execute(action, snapshot)` after durable claim. The registered business function returns a report, a request to park or a transport receipt. The adapter binds the response to the claim, saves the outcome and releases a finished turn. Transport acceptance alone never releases a running turn.
- `close()` releases the local database connection. Reopen the same file to resume. Losing an acknowledgement cannot authorize a repeat call.

## Frozen observations

| Cases | Required observations |
| --- | --- |
| C01, 08, 15, R03, R08 | Two same-text assignments to W have distinct versions. T1 parks and T2 finishes first. A transfers T1 to B after a human note. The stale owner and old grant have no effect. One repeated answer produces one resume. Interrupt the writer after R1 commits. Check continued and held B separately. |
| C01b, 04, R04 | Two callbacks overlap in one session. Both questions have identical text. Reject a missing ID, crossed question IDs and crossed versions. Accept Q2, a human note, then Q1. Separately give A and B one shared slot and have both ask the other a question. Match each answer to its own attempt. |
| 01 to 03, 09, R01 to R03, R09 | Fair admission, two prerequisites, failed and cancelled prerequisites, a waiting parent with a required grandchild, one slot, atomic cycle rejection and cancellation while parked. |
| 05 to 07, 10, 11, 13, R05 to R07, R10, R11 | A refused steer retains the queue. An authorized retry survives two restarts. Unknown delivery and expired evidence cannot create new work. A late success after a stop stays visible without starting a dependent. |
| 12, 14, R12 | Reciprocal notification routes terminate after one notice. Results keep separate IDs around a pending named question. |
| 16 | Two consumers of one SQLite scope contend for the final turn. Verify one external start, then release and reject a stale release. |

The contract records external calls separately from the database. The process cases use isolated files and explicit synchronization. The callbacks implement the test workload. They do not select winners, match answers, allocate grants or reconcile recovery. These checks cover the small process host. Other host protocols, cross-database coordination, end-to-end platform replacement and the full fault matrix have separate acceptance criteria.

## Reproduction and cost

Run only in the dedicated GitHub Actions consumer on Node 24.14.0. Archive the pinned commit, run `npm pack --ignore-scripts` in the archive and install the tarball offline in an empty consumer. Copy `examples/sqlite/host.mjs` from that commit into the consumer root. Its SHA-256 is `a3d86838a2aa1f06f059a714c1be9fb80cd3b7b4184f051ce99eacc42ece646e`. Copy this directory's contents beside it. Run `node --test baseline.test.mjs`. Preserve the exact package, consumer manifest, versions, stdout, traces, timings and resource use.

Count every nonblank physical production line of each adapter, including imports and braces. Include necessary manifests, adapter-specific installation, configuration, migrations, recovery and rollback. Neither arm has a project formatter. Both use LF and one statement per line. Report package size, dependencies, permissions, persistent tables, services, setup steps, cold and warm timings, peak memory and failures separately. The shared workload, frozen library, test runner, generated lock and these notes are outside the code delta. Report their sizes separately. A0's missing behavior gives no credit. Until both installed consumers pass all equivalent checks and the lowest eligible A is known, the 25% threshold remains unverified.
