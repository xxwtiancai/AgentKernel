# Development status

The [v2 verification log](architecture/coordination/evidence/v2/README.md)
tracks G1 through G8. G1 verified the [Node API](api/v2.md) from a private
tarball. The first [recovery path](api/sqlite.md) and the three G6a
host preflights passed. G2a verified the [Paseo review channel](../integrations/paseo/managed/review/README.md)
through process death, handoff and recovery. G3 passed its scoped recovery checks.
The [Paseo client pairs](https://github.com/xxwtiancai/AgentKernel/actions/runs/52838050482)
and [three interrupted handoffs](https://github.com/xxwtiancai/AgentKernel/actions/runs/52837665612)
passed G2 using Qwen3 4B Instruct 2507. The G4 small application used
28 lines of integration code and configuration, down from 163. Its installed
runtime was slower and used more memory. Paseo, Orca and T3 Code verified their
[G6b responsibilities](architecture/coordination/evidence/v2/510d2f5/) on the same
SDK. G5 still needs an individual approval for a temporary merge and final
review. The [Python API](api/python-coordination.md) and [cross-process
clients](api/line.md) have initial runs. Full host takeover and G8 remain open.

[简体中文](progress.zh-CN.md) · [Home](../README.md) · [Change log](../CHANGELOG.md) · [CI history](https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml)

**Development preview · 2026-12-29.** Use the source checkout to try the
current implementation. Version names in the evidence identify local
builds. The project has not issued a stable release.

## Coordination preview · 2026-12-29

The optional [Node coordination entry](api/README.md#coordinate-agents)
lets one process run a team or lets a host supply its own snapshot, outbox
and admission policy. The root Scheduler API stays available.

[The first integration run with both hosts](https://github.com/xxwtiancai/AgentKernel/actions/runs/52576852599)
tested the package on Node 18 and 24. The [SQLite host](../examples/sqlite/README.md)
exercised contention, rollback, replay and restart. [Paseo](../integrations/paseo/README.md)
used real client handles and plugin registration with a scripted daemon.
[Pi](../adapters/pi/README.md) loaded a patch review extension and ran its
handler against local fixtures. No vendor deployment, live model call,
production adoption or throughput improvement is claimed.

## Embedded scheduling · 2026-12-29

Python and Node hosts now have [native SDKs](api/README.md) for calls
that share an event loop. They use explicit, resizable capacity. Separate
processes continue to use the CLI and its local pressure policy. Neither
mode grants permission to execute a tool.

[Hosted checks](https://github.com/xxwtiancai/AgentKernel/actions/runs/52546560112)
installed a wheel and npm archive in isolated consumers, executed the
notebook and exercised the browser controls at 390 and 1152 pixels.
The two [OpenSandbox clients](../examples/opensandbox/README.md) called a
real execd container with fixture endpoint discovery and preserved exit 7.
There is no registry release, full sandbox lifecycle test or SDK performance
claim.

## Multi-agent connections · 2026-12-29

[First client replay](https://github.com/xxwtiancai/AgentKernel/actions/runs/52450368486)
found that macOS login Bash could reorder PATH ahead of the installed Make
shim. Gemini's automatic model routing also consumed an extra replay event.
We scoped the Bash startup guard to launched clients and selected an explicit
model in the fixture. [Both pairs passed](https://github.com/xxwtiancai/AgentKernel/actions/runs/52450696000)
with real CLI processes, local responses and a shared single slot. The
[connection guide](guides/agents.md#connect-multiple-agents) distinguishes
detected command names from tested clients.

## General local scheduling · 2026-12-29

One queue now serves [scoped launchers and direct commands](guides/agents.md#private-queue).
A clean private installation writes no startup settings. [Integration tests](../tests/integration/test_auto_local.py)
cover stale shells, corrupted or missing settings, nested commands, priority,
concurrent launchers and uninstall. The optional background policy targets
only the admitted command. The [hosted comparison](benchmarks/scheduler-comparison.md)
tracks both modes, unwrapped execution, Hostslot and stock Ripsaw.
Tool-level measurements do not establish compatibility with every IDE.

## Default scheduling · 2026-12-29

The [cross-session regression](https://github.com/xxwtiancai/AgentKernel/actions/runs/52430462434)
showed a queued sibling taking the only slot ahead of a different agent's
first command. The [installed-client tests](../tests/integration/test_auto.py)
now hold and release real processes over four rounds with equal raw IDs
in Codex and Claude Code. They also check a legacy upgrade, damaged
receipts and preservation of settings. [Pressure recovery](../packages/cli/internal/autorun/admit_test.go)
uses injected readings to check a withdrawal and recovery at grant time.

The [first screen](https://github.com/xxwtiancai/AgentKernel/actions/runs/52430980399)
doubled macOS elapsed time under a policy that allowed historical load to serialize the queue. That screen did not log individual pressure decisions.
[Two slots with one worker](https://github.com/xxwtiancai/AgentKernel/actions/runs/52431699703)
still slowed the Linux build by 8.63% relative to bf89204. We tested
[a wider queue](https://github.com/xxwtiancai/AgentKernel/actions/runs/52432421529),
then [added incremental builds](https://github.com/xxwtiancai/AgentKernel/actions/runs/52433019933).
The first [18-block comparison](https://github.com/xxwtiancai/AgentKernel/actions/runs/52433881453)
cut Linux warm build time by 11.89% and test time by 16.29%, yet the
mixed batch took 9.57% longer than bf89204. We tested a higher share
for Go compilation in a [second comparison](https://github.com/xxwtiancai/AgentKernel/actions/runs/52434705436).

[Measured results, trade-offs and exact builds](benchmarks/auto-performance.md) ·
[How automatic mode works](guides/agents.md#manage-the-queue)

## Local build handoff · 2026-12-27

The default automatic mode used to let every waiter sleep for 25 ms
between scans. A newcomer could run while the earlier request slept.
[Two failing tests](https://github.com/xxwtiancai/AgentKernel/actions/runs/52127580709)
established the missing reservation. One waiter now checks all slots.
A single slot uses blocking admission. macOS can also wake the waiter on
a file unlock. The change is in the development preview, after RC2.

The target was to halve release-to-entry P95 and shorten a burst of
twelve checks without exceeding capacity or letting late arrivals pass
the current waiter. The [hosted comparison](https://github.com/xxwtiancai/AgentKernel/actions/runs/52129652384)
paired [3778298](https://github.com/xxwtiancai/AgentKernel/commit/37782982d2eec5d5ba4d40447bfdf544111e04fd)
with [b63d8b9](https://github.com/xxwtiancai/AgentKernel/commit/b63d8b9a46a16a5081970caba652495bfb536358).
Each row used 60 paired blocks on one runner, seed 619403. Times are ms.

| Host and slots | Handoff P95 | Median for 12 checks | Newcomer first |
| --- | ---: | ---: | ---: |
| Linux x86-64 · 2 | 26.514 → 6.459 | 68.447 → 46.543 | 59/60 → 0/60 |
| macOS arm64 · 2 | 41.572 → 16.982 | 203.272 → 167.201 | 38/60 → 0/60 |
| Linux x86-64 · 1 | 26.189 → 2.818 | 140.809 → 51.218 | 59/60 → 0/60 |
| macOS arm64 · 1 | 40.503 → 15.117 | 333.163 → 266.626 | 43/60 → 0/60 |

**The observed targets were met.** With two slots the 95% paired bootstrap
interval for the P95 reduction was 71.18–77.28% on Linux and 44.33–68.61%
on macOS. The latter includes smaller gains than 50%. Batch medians fell
32.00% and 17.74%. A single unqueued check on macOS had no clear change.

The [first screen](https://github.com/xxwtiancai/AgentKernel/actions/runs/52128087436)
and [second run](https://github.com/xxwtiancai/AgentKernel/actions/runs/52128906772)
used timed checks alone. Their two-slot macOS P95 reductions differed
(66.25% and 49.00%). The second result motivated unlock notifications.
Runs used different hosts, so they cannot isolate the notification's
effect. See the [method and replay commands](../benchmarks/README.md#local-agent-handoff).
The driver used installed shims, session markers and actual Make and Git
processes. These timings do not measure an editor or the RC2 pool.

The [regressions](../tests/integration/test_auto.py) cover releasing the second
slot, maintaining parallelism and cancellation. Kernel lock order is not
guaranteed. Revisit local admission if a stalled queue leader is observed
or a paired repeat misses the screen. The separate foreground limit below
remains open.

## Hosted verification

[The first public build](https://github.com/xxwtiancai/AgentKernel/actions/runs/52074181051)
passed all ten jobs on commit
[`ef541ae`](https://github.com/xxwtiancai/AgentKernel/commit/ef541ae6ae465e244957d66fe7eec098a2734dbb).
GitHub ran the source tests on Linux and macOS with Go 1.24.x and
stable. Separate native jobs unpacked and exercised the CLI and both
server modes on Linux amd64, Linux arm64, Apple silicon and Intel Mac.
The run produced one set of CLI archives and four runtime artifacts.
These are temporary CI downloads. Use the latest successful run for
the corresponding source revision.

## What works today

| Area | Implementation | What was checked |
| --- | --- | --- |
| Codex and Claude Code | Opt-in [build and test routing](guides/agents.md) with session turns and adaptive concurrency | [Isolated shell tests](../tests/integration/test_auto.py) cover configuration, contention, skipped commands, original arguments and exit codes. |
| One foreground command per request | Stable IDs, attached standard streams, status, cancellation and terminal receipts | [Real client tests](../tests/integration/foreground_test.go) cover exits, timeouts, disconnection, restart and nested calls. |
| One optional server | Project and root CPU accounting, bounded overlap and one interactive turn when authorized | [Policy tests](../packages/cli/pool/_policy/agentkernel_test.go) keep three roots backlogged for 200 turns and check 100 alternating interactive and background grants. |
| Shared output | A common lock label plus an inherited advisory lock | [Restart tests](../tests/integration/foreground_test.go) cover a surviving writer. Tools that discard descriptors still need native locking. |
| Tool limits | Cargo jobserver caps and Playwright workers for recognized direct calls | [Real fixtures](../benchmarks/tools/README.md) check new artifacts and actual workers. Explicit native limits win. |
| Operator controls | Inspect waits or cancel one attempt by its full ID | [Current code](../packages/cli/internal/backend/submit.go) rejects inconsistent acceptance frames and [cancellation](../packages/cli/internal/backend/cancel.go) rejects null or unrelated replies. |
| Packaging | Repeated four-target CLI builds and a separate three-program runtime for each native job | [Release checks](guides/releasing.md) distinguish local verification, emulation and hosted runners. See each workflow's result for that exact revision. |

**Default behavior.** A cold managed command starts stock Ripsaw. The
optimized server requires an explicit `ak serve` on the same idle endpoint.
Its defaults are 100 ms sampling, no added niceness and interactive
preference disabled. The README enables explicit interactive checks. The RC2 charts use 200 ms. Only participating commands share the budget.

## How the implementation evolved

| Stage | Evidence and decision |
| --- | --- |
| Stock integration | [The first study](benchmarks/evaluation.md) found that bursts serialized on a busy host. Its opening probe missed the active payload in 16 of 30 project-grouped trials. |
| RC1 | [The optional pool](../packages/cli/pool/README.md) keeps admission inside the existing event loop. The benchmark added full-window measurements, tuned controls and real tools. Two early browser failures remain in [the original calibration](../benchmarks/results/tools/study-initial-darwin-arm64.jsonl.gz). Later trials separated test discovery from temporary compiler files. |
| RC2 | A disk-space notice could arrive before the acknowledgment. [The fix](https://github.com/xxwtiancai/AgentKernel/commit/dc891ccce3a81e4c04639460d123aea373208f0f) kept the job attached. [The package record](../benchmarks/results/runtime-v0.2.0-rc.2-darwin-arm64.json) includes local Pi and Qwen Code shell checks without model calls. |
| Current source | [Protocol hardening](https://github.com/xxwtiancai/AgentKernel/commit/f27a48068d15247b7b16bc5551a58070312ae493) added seven regression cases for malformed replies. No new performance estimate is attributed to that change. |

## Results and remaining work

- **Passed in the RC2 test.** The 200 ms profile completed 4,230/4,230
  commands across six scenarios. Against tuned Ripsaw, burst throughput
  rose 7.65%, small-session entry P95 fell 59.28% and the ordinary
  per-root interactive comparison improved 51.43%.
- **Open.** The independent foreground probe exceeded its 5% limit on
  both the burst (+6.18%) and the stream (+13.92%). A separate project
  for native interactive work narrowed the return-time advantage to
  24.17%, with a confidence interval crossing zero. Named locks cost
  9.69% throughput against tuned native limits. Keep both costs visible
  in future comparisons.
- **Rejected.** An [8 ms delay](../benchmarks/experiments/README.md) failed the
  throughput screen against direct execution. The release excludes it.
- **Limited evidence.** The Git/gofmt and Cargo/Chromium performance studies
  used RC1. The former demonstrated a gain. The latter was inconclusive.
  Those RC1 and RC2 pool measurements come from one busy Apple silicon Mac.
- **Replay only.** Joint worker selection and lookahead run in the
  [simulator](replay.md). Live tools use explicitly authorized caps.
- **Next validation priorities.** Keep the independent foreground limit
  while retaining the throughput gain. Repeat on more hosts and measure
  an actual editor interaction. No cross-machine scheduler or general
  process isolation is claimed.

[Paired results and confidence intervals](benchmarks/performance.md) · [Reproduce the studies](../benchmarks/compare.md) · [Source revision map](provenance.md)

## Verify locally

`make ci` rebuilds both backends and runs tests, fuzzing, evidence checks
and packaging. `make evidence` verifies the [recorded inventory](../benchmarks/results/index.json)
and regenerates the benchmark reports without rerunning the workloads.
Use `make perf` after setup for fresh, isolated measurements. A successful
CI run checks implementation and evidence integrity. It cannot guarantee
a speedup on another machine.
