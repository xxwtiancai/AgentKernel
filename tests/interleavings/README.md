# C05 seeded correctness runs

The [workflow](../../.github/workflows/interleavings.yml) uses a fresh
consumer of the private archive on the pinned Linux runner. It exercises
the [frozen event mix](../../docs/architecture/coordination/evidence/comparisons.md#固定输入与反例)
and [recovery rules](../../docs/roadmap/test-spec-agentkernel-v2.md).

## Inputs

[protocol.mjs](protocol.mjs) materializes the 100 seeds from 0 through
99 and their schedules before loading the package. Each seed has a fresh
file, one retained root attempt and ten ordered blocks of ten business
commands. One submit creates runnable work. The other depends on the
unfinished root. The block also contains a question, park, answer, exact
answer replay, handoff, report, stop or release, and tick.

The generator selects a random currently eligible event. Asking precedes
parking and replying. The reply can arrive before parking. Handoff can
precede the question, redirect an unanswered question, or occur after
the reply. The tick follows the runnable submit, park, handoff and
answer. Cancellation precedes the late report, while normal release
follows its result. The first block always completes. The second always
cancels. Further choices and all enabled orderings depend on the seed.

R03 runs a single-slot setup before those 100 inputs. A final R08
transfer checks the resulting destination. The host additionally sends
receipts, duplicate and unauthorized probes, and stale writes. These
operations are separate from the 100 inputs. The decision clock advances
by 10 ms per checked decision. The run caps each trace at 1,000 such
decisions and requires uncertain work to be visible within 60 seconds.
No service delay, performance matrix or actual model is represented.

## Independent checks

Before running the candidate, the judge must reject deliberate loss,
duplicates, recipient substitutions, stale writes and excessive grants.
Each scheduled decision compares the exported preview with the SQLite
transaction. A separate connection checks the committed state. The
script also checks expected outcomes and external effects against the
task requirements independently of that comparison.

At block `seed % 10`, two worker processes read the same revision before
a barrier lets them compete for the same start. A separate receiver
appends every accepted claim, without deduplication, to a durable file.
Forced acknowledgement loss exercises R10. R11 retains the granted
slot until explicit stop evidence and archives late reports. Separate
recovery cases distinguish acceptance, a fenced failed send and an
empty lookup with no proof of nonexecution.

## Evidence and replay

The artifact includes input and source digests, package, environment,
control results, raw per-seed records and a compact summary. Re-run the
same workflow at its recorded commit with the same archive to reproduce
the deterministic business inputs. Process scheduling and timings can
differ. Only a complete 100-seed run writes `verdict.json`.

The first failure keeps its input prefix, observed commands and
receiver evidence. The runner replays reduced inputs on fresh databases.
The reduction preserves the failing operation, input step and assertion
site. It reports a one-deletion minimum only after an exhaustive final
pass. A flaky failure or a reduction timeout leaves the original prefix
marked non-minimal. These cases complement the separate C04 crash
matrix and do not establish full G3 acceptance.
