# T3 Code completion preflight

G6a exercises the native `delegated_task.wake-policy` command for one
finished app-owned child. The [pinned server test](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/Orchestrator.control-reads.test.ts#L2434-L2553)
drives Orchestrator, its projection, EventSink and SQLite. The lock holder
[reads the parent and calls the production planner](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/Orchestrator.ts#L13619-L13705).
It changes the completed child's wake policy to `always`. The parent has
no previous delivery. The planner must allocate one message ID and reserve
a delivery for that child. The committed projection must show `claimed`.

## Frozen B3 input

Run [run.sh](run.sh) only in the [isolated host job](../../../.github/workflows/host-preflight.yml).
It checks the pinned commit and source hashes, copies the host using
`git archive`, and installs the server workspace with its existing lockfile.
Each pass has a fresh home, test process, and SQLite database. Each case
has a five-minute limit. [The judge](judge.mjs) must first reject corrupted
observations, including a second allocation and a missing outcome.

1. A0 runs the original test without edits. A1 equals A0 for this case.
   T3 supplies the command and completion behavior. No additional native
   business logic is required. No relative saving can be computed.
2. The measured control inserts [counters](instrument.mjs) in the temporary
   copy. It records planner entries, the allocation branch, the reservation,
   and calls to the native continuation queue. SQL reads around the command
   record connection changes, messages, runs, outbox rows and attempt counts.
   The test reads the resulting task through its existing query.
3. The shadow pass enables [one observer](observer.mjs) on the same counters.
   It receives the existing parent run ID, child ID, completion status and
   archive and deletion flags. It uses the installed public v2 readiness
   decision for that prerequisite only. It cannot issue a database query,
   choose a message ID, or request a wake through this interface. The native
   planner still makes every decision. The judge checks the advice and
   compares all recorded fields. Time and peak RSS include the test runner.

The raw reports are `t3-native.json` and `t3-shadow.json`. The script also
records the input digests, controls, timings and the verdict. The upstream
source and tests remain in the temporary workspace under their [MIT notice](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/LICENSE).
No provider or model is called. The upstream test disables its EffectWorker
and supplies a test provider registry. It can establish only the exercised
server and SQLite behavior. It cannot prove physical sends, live credentials,
a desktop session, or full G6a exit. Queue offers are observations of calls,
not acknowledgments. Other allocators and eventual remote effects remain
unobserved.

## Open obligations

[The host inventory](../../../docs/architecture/coordination/coverage/t3code.md#replacement)
defines all 14 entry families. HT04 and HT13 still need the queued sibling,
already started, acknowledged and stale-batch branches. A real production
EffectWorker with an authorized isolated receiver and independent evidence of
no extra delivery is still required. U01 lacks current restricted-member,
plugin, and paired-device catalogs. Never collect them by re-reading final
task status, initiating pairing, or refreshing a credential.

| Responsibility | Native sites still in control |
| --- | --- |
| K01 | TC01, TC04, TC05, TC08, TC09, TC12 admit work and bind identity. |
| K02 | TC01, TC05, TC07, TC11 evaluate waits, dependency and workflow state. |
| K03 | TC02, TC03, TC05, TC10, TC12 choose candidates and execution targets. |
| K04 | TC02, TC03, TC04, TC06, TC10, TC11, TC12 reserve resources and start work. |
| K05 | TC05, TC07, TC13, TC14 decide what to offer. This probe observes one TC07 path. |
| K06 | TC07, TC08, TC12, TC14 assign outcomes to attempts and batches. |
| K07 | TC02, TC03, TC04, TC06, TC08 to TC14 own timers, retries and recovery. |
| K08 | TC07, TC11, TC12, TC14 control stopping and transfer. |

The unchanged host build is the rollback reference. The shadow has no
business writes to transfer. A deployable L1 switch, L2 ownership migration,
B3 full-cost pair and a durable rollback exercise all remain open.
