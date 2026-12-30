# First stock-pool evaluation

This report describes the original stock-only client. See the
[optimized pool evaluation](performance.md) for the new preflight,
bounded overlap and full-window measurements.

[简体中文](evaluation.zh-CN.md)

The experiments answer three different questions. The live tests check
whether commands run with the requested behavior. Replay checks whether a
particular policy makes the expected decisions. Paired measurements check
whether users might benefit on a specific workload. Success on one question
does not settle the others.

## Execution checks

| Check | Evidence | Interpretation |
| --- | --- | --- |
| Independent clients | [Go integration tests](../../tests/integration/foreground_test.go) on macOS arm64 and a Linux arm64 container | Two clients see the same private server. A second named holder waits, can be cancelled before launch, and does not cancel the first. |
| Lifecycle | The same suite checks pool death, client death, signal exit, timeout, nested grants, cold startup, ID reuse and post-crash exclusivity | Loss of a service is an unknown outcome. A surviving foreground writer keeping the advisory descriptor prevents a conflicting restart. |
| Command fidelity | Empty, multiline, large and non-UTF-8 arguments, cwd, stdin, stdout, stderr and exit 37 | Claims are scoped to attached, non-daemonizing processes. The stock backend reports target signal termination as 128 plus signal. |
| Tool settings | [Recorded runner checks](../../benchmarks/results/tools-darwin-arm64.json) and [fixture](../../benchmarks/tools/README.md) | Each Cargo run completed six build scripts. Each Playwright run completed six real page checks using a local browser. |
| Offline decisions | [Trace fixtures](../../examples/replay) and [invariant tests](../../packages/cli/internal/replay/scheduler_test.go) | The mixed trace gives `a → b → d → c`, 3 workers for `b`, and a remaining budget of 3 CPU units and 2 GiB. No live worker selection follows from this. |

The tool check used Cargo 1.101.0, Playwright Test 1.62.1, Node 24.7.0 and
Chrome for Testing 156.0.8078.4 on macOS. Both adapters produced measured
peak overlap of 1 and 2 in their respective single-tool runs. An explicit
native setting of 1 stayed at 1 when the wrapper requested 2. Playwright
used exactly the expected number of worker PIDs. This experiment deliberately
adds waits to make the intervals visible. It cannot establish a speedup.
The independent fixtures use local sources and in-memory page content.
In the additional simultaneous pair, Cargo and Playwright launched 21 ms
apart and their command lifetimes overlapped for 3,312 ms. Both reached a
peak of two in their own recorded intervals. The pool budget was 4 with
host idle feedback disabled for this correctness check. The two caps were
chosen in advance. This does not test automatic cross-tool allocation.

### Two agent command runners

[Pi 1.4.0 and Qwen Code core 0.30.9](../../benchmarks/results/agent-runners-darwin-arm64.json)
used their actual local shell implementations from separate Node processes.
Each observed the same pool ID, PID and start time. In both role orders the
waiter reported a label hold and returned 130 after cancellation. The holder
returned 0 and the pool emptied. No waiter command wrote its side effect.
Only the local execution layer was exercised. There were no model calls,
chat messages, approval changes or live IDE sessions. See the
[reproduction procedure](../../benchmarks/README.md).

## Measurement protocol

- Apple silicon, macOS 27.2.1 (Darwin 27.2.0), 10 logical CPUs, 32 GiB RAM,
  AC power and low power mode off at inspection. The machine had substantial
  competing work. Temperature and other applications were not controlled.
- The Python 3.9.6 driver launches the same fixed schedules through separate
  processes. The driver and descendants run with a niceness increment of 8.
  A fresh user-owned temporary pool is started outside the measured interval
  for each managed trial. Workload startup, queueing and client exit count.
- The backend build is [Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6).
  Every managed arm uses a 2-CPU budget, 2 live slots, 50 ms samples,
  disk observation, host idle feedback and session accounting. Empty
  history at the start of a trial does not disable stock learning within it.
- The [driver protocol](../../benchmarks/README.md) defines the synthetic tasks,
  probe period, unit of work and clock domains. A paired block is one
  randomized pass over all arms for a workload. Each batch contains 100
  fixed-arrival probe observations. The probe measures a small compression
  task and its delay, independent of the managed commands.
- For each arm we retain all original tasks, including failures. An arm with
  any failed task loses its timing comparison in that workload. Reported
  intervals come from 2,000 whole-block bootstrap resamples. Except for the
  single small request per fanout block, percentage estimates are medians of
  paired changes and need not equal ratios of the displayed medians.
- The fanout comparison uses the nearest-rank P95 across 30 small requests
  per arm. That is only the second-largest observation. Treat tail differences
  cautiously, particularly when the interval includes zero.

### Decision criteria

| Hypothesis | Primary metric | Safeguards |
| --- | --- | --- |
| First-wave coordination | Independent probe P95 improves by at least 20% | At most 5% useful-throughput loss and no additional resource failures |
| Session grouping | Small-root start P95 improves by at least 25% | At most 10% large-root slowdown, 5% batch slowdown and no starvation |
| Low pressure | Median overhead at most 5% on a task over one second | Include task and client startup. Do not count bypassed commands. |

Use the strongest feasible control for each claim. Evaluate improvements
only with complete paired data and an interval excluding zero. Claiming a
minimum improvement also requires the confidence bound to reach it. A better
result against a weaker control can justify offering a setting without
establishing an advantage over tuned stock Ripsaw.

## Development pilot

The [first raw trace](../../benchmarks/results/pilot-darwin-arm64.jsonl.gz) includes
30 blocks × 4 cases × 7 arms, or **840 batches and 3,780 commands**. Seed 421.
The early client had a separate status subprocess before the final exec and
did not yet have the post-crash guard. This trace is retained for failure
analysis and must not be pooled with later measurements.

| Observation | Development result |
| --- | --- |
| Lock contention, successful commands | Direct 63/120, fixed four 68/120, fixed two 120/120, stock 120/120, early ak 119/120 |
| Mixed batch, median elapsed | Direct 450.3 ms, stock 763.1 ms, early ak 880.2 ms |
| Small-root P95, 10-to-1 fanout | Stock project 3,319.8 ms, stock session 622.8 ms, early ak 3,941.6 ms |
| Low-pressure paired overhead, early ak vs direct | +6.61%, 95% interval +4.12% to +9.61% |

The failed AgentKernel client exited by signal 4 in block 5 (zero-based).
The local Darwin diagnostic identified the matching Ripsaw binary at the
loader entry point, with a child-exit termination indicator. There was no
payload marker. This is consistent with a signal arriving near exec. It does
not prove a unique root cause. The next version removed the child process
from preflight, checking Go build metadata and reading the pinned status
protocol directly. It also added opt-in session grouping and a nonblocking
post-crash guard. The two revisions are not a single-variable ablation.

Across all 90 managed mixed batches, only one launch preceded the first
post-launch sample. There was no measured cold burst of multiple starts to
fix in this pilot. The simulated multi-worker claim remains a separate
hypothesis.

## Eight-arm validation

The [validation trace](../../benchmarks/results/validation-darwin-arm64.jsonl.gz)
uses a fresh seed (20261227), 30 paired blocks, 4 cases and 8 arms.
**960 batches, 4,320 original tasks, 96,000 probe observations.** The two
AgentKernel arms completed 1,080 of 1,080 commands. The pilot's signal-4
failure was not observed again. That does not rule out future crashes.

### Contention and the cost of admission

| Measure | Direct | Fixed 2 | Stock project | Stock session | ak project | ak session |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Successful lock tasks / 120 | 65 | 120 | 120 | 120 | 120 | 120 |
| Mixed batch median, ms | 496.6 | 463.1 | 865.6 | 907.6 | 898.9 | 900.0 |
| Mixed probe P95, median ms | 6.37 | 5.16 | 5.13 | 4.37 | 4.17 | 6.02 |
| Mixed completed units/min, median | 241.8 | 259.6 | 138.8 | 132.3 | 133.5 | 133.4 |
| Fanout small-root wait P95, ms | 558.9 | 3,143.6 | 6,537.4 | 1,227.6 | 5,075.8 | 1,024.6 |
| Fanout batch median, ms | 539.0 | 1,302.9 | 2,634.2 | 2,735.3 | 2,963.7 | 2,608.7 |

- **Lock safety.** The fixed-four control completed 63/120. The two failing
  arms had 55 and 57 immediate lock conflicts. They receive no speed ranking.
  Both fixed-one and fixed-two also avoided conflicts in this particular
  arrival order. Named serialization is useful here and is already available
  in stock Ripsaw. A fixed width alone cannot identify a specific resource.
- **Fanout.** Changing only grouping inside AgentKernel reduced the small
  root's wait P95 by **79.81%** (paired bootstrap 95% interval 74.14% to
  84.99%). The paired batch change was −8.08% and the large-root change was
  −5.58%. This supports an opt-in switch when one project dominates. The
  comparison against tuned stock session mapping was −16.54% (interval
  −43.07% to +17.01%), with +4.20% batch time. The improvement over that
  control is inconclusive. Unrestricted direct execution had a shorter wait.
- **First wave.** Of 120 managed mixed trials, 71 received both jobs in one
  sampling window. All 120 launched just one task before the first sample
  after launch. Relative to direct execution, the default AgentKernel arm
  changed the probe P95 by −1.93 ms (interval −3.79 to +0.64 ms) and useful
  throughput by **−44.28%** (interval −49.98% to −41.29%). This fails the
  throughput safeguard. A tuned stock project had similar batch time to
  AgentKernel (paired difference −0.55%, interval −8.50% to +6.59%).
- **Light load.** For the 1.1 s wait, default AgentKernel added a paired
  median **3.94%** versus direct (interval +3.21% to +5.79%). The point
  estimate is below 5%, but a universal 5% ceiling is unsupported.

The synthetic fanout values measure time from scheduled readiness through
Python payload entry. Host interference and interpreter startup are included.
They cannot be read as scheduler-only queueing times. The 2-CPU budget and
host idle gate were deliberately restrictive. Do not apply these ratios to
a differently sized default pool.

## Three prebuilt Go test suites

A separate fanout experiment repeated the seven arms across AgentKernel,
Ripsaw and Go's x/sync. Each package used 30 randomized paired blocks,
seed 2701. All **6,930 commands in 630 batches** completed with the
predeclared test counts. Repeated test functions are workload, not
independent samples. The CLI is the same build as the eight-arm validation.
The [native runner](../../benchmarks/README.md) is frozen at [`504de466a`](https://github.com/xxwtiancai/AgentKernel/commit/504de466aa81a69436db1eb06a9e3bcf44e8acf3).

Wait columns show the small root's entry P95 in milliseconds. The final
three columns compare session grouping **inside AgentKernel** against its
default project grouping. Brackets give a 95% interval in percent. Batch
and large-root times are paired median changes.

| Package | Direct | Stock session | ak project | ak session | Wait change [95%] | Batch | Large root |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [AgentKernel](../../benchmarks/results/fanout-agentkernel-darwin-arm64.jsonl.gz) | 309.7 | 369.3 | 2,269.4 | 406.6 | -82.08% [-83.47, -81.24] | +0.75% | +4.37% |
| [Ripsaw](../../benchmarks/results/fanout-ripsaw-darwin-arm64.jsonl.gz) | 258.9 | 363.0 | 2,095.5 | 380.4 | -81.85% [-83.15, -78.70] | +1.06% | +4.49% |
| [x/sync](../../benchmarks/results/fanout-sync-darwin-arm64.jsonl.gz) | 244.2 | 356.1 | 2,418.6 | 372.1 | -84.61% [-85.83, -83.12] | +0.25% | +4.33% |

The individual results link to the raw rows. No batch was filtered by
arrival order. The small root actually received the last backend ID in
13/30, 15/30 and 18/30 default trials and 18/30, 13/30 and 18/30
session-grouped trials, respectively. With session grouping it entered
before the last background client exited in all 90 trials. Its complete
response P95 fell from 2,342 to 492 ms, 2,125 to 442 ms and 2,455 to 422 ms.

Against **native session mapping**, the equivalent AgentKernel arm had a
higher small-root wait P95 on all three packages (+10.10%, +4.79% and
+4.49%). Only the first comparison excluded zero. The paired batch overheads
versus native session mapping were +6.60%, +7.72% and +4.35%. Direct execution
was faster for these bounded tests. This experiment supports the grouping
choice within a constrained pool, not a claim of faster execution than the
underlying scheduler. It cannot establish cross-project fairness.

The common Python wrapper records entry before invoking the native binary.
The Ripsaw test exercises simulated memory claims, and x/sync includes an
intentional short sleep. These are precompiled package tests on one busy
machine. They do not measure real memory exhaustion, compile latency or a
full developer workflow.

## Decision

Keep explicit named exclusivity and opt-in session mapping. Use native
execution for trivial reads and compare fixed limits on controlled builds.
Retain stock Ripsaw for live admission. The data do not justify a second
live scheduler, claiming an improvement over native session grouping, or
promoting automatic cross-tool launch plans out of replay.

## Reproduce

Use `python3 benchmarks/report.py benchmarks/results/pilot-darwin-arm64.jsonl.gz` to
recompute the pilot. Substitute `validation-darwin-arm64.jsonl.gz` for the
eight-arm results. The validation used the CLI at [`3bd1e2f7d`](https://github.com/xxwtiancai/AgentKernel/commit/3bd1e2f7d6becdfe3385cca2a76cc7e1e4c7542c) built with
Go 1.26.12, `-trimpath -buildvcs=false -ldflags "-X main.version=dev"`.
The exact driver revision is [`ab8e7e99f`](https://github.com/xxwtiancai/AgentKernel/commit/ab8e7e99facc8d3febc5b70a51993cd715be36c1). The subsequent CLI hardening
rejects a new tool limit inside an inherited grant. None of the measured
arms used that invocation form. With the pinned backend installed,
the command from that revision is

```sh
nice -n 8 python3 benchmarks/benchmark.py --output /tmp/ak-validation.jsonl \
  --blocks 30 --seed 20261227 --ak bin/ak --ripsaw bin/ripsaw
```

The measured Ripsaw build was compiled from the tagged source with
`-trimpath -buildvcs=true -ldflags "-X main.releaseTag=v0.5.7"`.
The separately installed Go module build reports the equivalent module
version and has a different digest. See the [harness](../../benchmarks/README.md) for fresh trials.
Never mix partial reruns, change the workload after inspecting a result, or
report a faster failure as a gain.
