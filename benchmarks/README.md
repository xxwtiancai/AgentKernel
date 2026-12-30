# Local comparison harness

For the optimized pool, use the [paired comparison](compare.md) and
the [native developer and browser workloads](tools/README.md). The
original driver below reproduces the first stock-pool experiments.
A new trial's `stock` label in `compare.py` uses per-session projects,
corresponding to the original `session` arm below.

This diagnostic sends the same scheduled work through several launch paths. It
measures real subprocesses and a separate foreground probe. The payloads are
synthetic. They cannot establish IDE responsiveness, performance on a project,
or the value of the offline scheduling policies.

## Comparing local schedulers

[Local scheduler comparison](../.github/workflows/local-schedulers.yml) uses
[the same incremental build and test burst](#installed-automatic-scheduling)
for five routes. All commands start under a clean allowlisted environment
with separate temporary homes. Go's dependency cache is primed and shared.
Each program receives the same tool arguments, two simulated session
identities and the same +80 ms deadline for the late request. No editor,
account, real assistant or LLM is launched.

| Route | Policy |
| --- | --- |
| `direct` | Unwrapped Go |
| `hostslot` | [v0.11.1](https://github.com/ryusenkei-inc/hostslot/tree/91c979692809865b356482dd8b160a56bb85ae55), `run --priority background` with default machine limits, source and stable command labels |
| `ripsaw` | [v0.5.7](https://github.com/shreeve/ripsaw/tree/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6), two CPUs, two live jobs, session accounting, 200 ms sampling, host idle off, separate project keys for the sessions |
| `ak` | A fresh private queue with the normal CPU-dependent ceiling and `ak exec` |
| `background` | Same private configuration with `ak exec --background` |

These are distinct configurations. They do not have identical resource
caps. The runner excludes installation, server startup, teardown and
verification from the timer. Both external daemons start fresh per trial.
This covers a cold job history, including any learning **within** the
burst. No `CI`, inherited worker limits or scheduler bypass flags are
in the workload environment. AgentKernel trace checks stay enabled.
Both AgentKernel arms require all nine local routes, with a positive
priority result required on each background command. The runner records
sanitized receipts for both external clients and rejects missing admissions
or service replacement. The explicit Hostslot command bypasses editor
hook setup. This study cannot establish compatibility inside an IDE sandbox.

For these five routes the memory sampler traverses parent-child relationships
from client and daemon PIDs, counting each process once. This includes
server-owned work even if it changes process groups. Sampling can miss
short-lived or reparented processes and RSS can double-count shared pages.
All other endpoints follow the definitions below.

Each ten-block sequence balances position and the immediately preceding
route. Each block runs all five routes, with no retries of failed work.
Intervals resample complete pairs on a single runner. The [driver](local_schedulers.py)
can replay an artifact with `python3 benchmarks/local_schedulers.py --report raw.jsonl`.
The published experiment used seed 184953. Subsequent CI checks use 784123
as a separate replication and do not replace the published observations.
See [the study](../docs/benchmarks/scheduler-comparison.md) for the recorded configuration,
per-trial observations and limitations.

## Installed automatic scheduling

The [real-project workflow](../.github/workflows/auto-projects.yml) runs on
GitHub-hosted Linux and macOS machines. A pull request checks six blocks per OS. Manual runs use three
independent jobs per OS and combine 18 blocks. [The driver](auto_projects.py)
uses CPython 3.13 and the Go toolchain recorded in each campaign. No server
or external model is involved.

| Arm | Execution |
| --- | --- |
| `direct` | Go on a clean PATH in a home without AgentKernel |
| `current` | Fresh default install of [bf89204](https://github.com/xxwtiancai/AgentKernel/commit/bf8920464e9c8c59e456f054c3cd262ec996d3aa), two fixed slots |
| `adaptive` | Fresh default install from the recorded candidate, including session turns and worker policy |

Both clients are built on the runner. The driver prepends only the installed
shim directory in each managed arm, sets agent identity variables and
captures routing traces. Shell startup, model calls and IDE rendering
are outside the timer. Each arm starts eight Codex jobs together. A second
session with a Claude Code marker requests the [x/sync](https://github.com/golang/sync/tree/1f920df1e8fcf601d1aaf0f2ea500e1d2ccce105/singleflight)
`TestDo` check at +80 ms. Its launcher waits for all eight initial
processes to start. A delayed dispatch still counts against the original
deadline. These are real processes with simulated session arrivals.

| Case | First eight jobs |
| --- | --- |
| `build` | Four AgentKernel and four [Ripsaw](https://github.com/shreeve/ripsaw/tree/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6) builds with a warm object cache and fresh linked executables |
| `fanout` | Eight uncached Go test runs, each requiring five passes of AgentKernel's `TestFiniteQueuesDrain` |
| `mixed` | Four incremental builds, two per project, interleaved with four of those test runs. A unique source comment via Go's file overlay invalidates the main package for each build. |

All arms use the same workload revisions, including bf89204 as the
AgentKernel build target. The driver warms the shared cache before timing,
uses unique outputs, disables Go proxy downloads, requires successful exit
and checks every expected test pass or executable path and version command.
Verification happens outside the measured interval.

**Endpoints**

- `wall_ms` runs from the scheduled burst until the last observed exit.
- `small_ms` runs from +80 ms through completion of the second session,
  including launch delay. `short_queue_ms` is the installed client's traced
  wait in integer milliseconds. Direct execution has no admission queue.
- `foreground_p95_ms` uses an independent [probe](probe.py) every 2 ms.
  It times a small compression round trip from its original deadline,
  including lateness, until the last job exits. It approximates sensitivity
  to CPU contention. It cannot establish UI or model response time.
- `cpu_peak_pct` is peak whole-host busy time over rolling windows of at
  least 200 ms. It includes the probe and runner services. Linux counts
  idle and I/O wait as idle time. macOS uses Mach CPU ticks.
- `rss_peak_mib` is the largest sampled sum of RSS across workload process
  groups, including wrappers. Sampling aims for 50 ms. Long gaps can miss
  a peak, shared pages may count more than once and detached processes
  can leave the measured groups. Treat it as a sampled footprint of these process groups.

**Pairing and replay**

Each six-block campaign uses every ordering of the three arms once and
shuffles case order. The combined report checks revisions, binary hashes,
host class, toolchain, distinct seeds and the complete expected order of
each independently randomized schedule. Each arm is summarized by its median. The change is
the median of `100 × (adaptive / control − 1)` within paired blocks.
The 95% percentile interval uses 2,000 bootstrap draws with replacement
within each runner. Intervals describe these runners and workloads.
They do not model the full variation across machines or control for
multiple comparisons. A zero-crossing interval is inconclusive.

Each artifact holds `raw.jsonl`, the observed trial metrics, candidate
revision and replayed report for 30 days. The workflow checks that direct
and replayed reports agree. The combined report accepts one or more
compatible raw files in seed order.

```sh
python3 benchmarks/auto_projects.py --report first/raw.jsonl second/raw.jsonl third/raw.jsonl
```

## Local agent handoff

The [handoff workflow](../.github/workflows/local-handoff.yml) compares the
PR base and candidate on the **same** Linux or macOS runner. Both clients
install into separate disposable homes. The driver resolves their real
Make shims using the agent session environment variables. It does not call
a model, an editor, or Ripsaw.

- **Handoff P95** starts when the driver releases a waiting Make recipe
  through stdin and ends when the next recipe signals entry. This includes
  teardown, admission and process startup. In two-slot mode the other slot
  stays occupied. The released slot alternates between blocks.
- **Overtaking** is measured separately. One contender has a 60–110 ms
  head start before a holder is released and a newcomer is submitted.
  Count which recipe enters first. The [integration tests](../tests/integration/test_auto.py)
  also check admission ownership explicitly and terminate a waiting process.
- **Elapsed time** includes the whole launch and exit of one check and a
  separate burst of twelve. Each `make check` runs `git diff --cached --check`
  against the same 4,096 staged lines. The driver checks the routing marker,
  child exit and completion ID. An error aborts the run and leaves partial
  evidence. Timing is diagnostic, with no speed threshold in the CI gate.

The two arms have the same release delays and balanced, shuffled ordering.
Each worker reports the ratio of candidate to baseline P95 or median,
minus one. The 95% intervals use 2,000 bootstrap samples of whole paired
blocks. Absolute times should only be compared within a run.

To repeat with two trusted binaries, choose a fresh output path. Use
`--slots 1` for the serialized control. The report command only reads the
JSONL file and needs no executable.

```sh
python3 benchmarks/handoff.py --base /path/to/old/ak --candidate bin/ak \
  --slots 2 --blocks 60 --seed 619403 --output /tmp/ak-handoff.jsonl
python3 benchmarks/handoff.py --report /tmp/ak-handoff.jsonl
```

## Run

Use Python 3.9+ on macOS or Linux. Only the Python standard library is needed.
Interactive runs print the first, last and roughly minute-spaced complete
block counts to stderr. Set `AK_BENCH_PROGRESS=1` for the same updates in
redirected logs. The measurement file and stdout remain machine-readable.
The progress clock is read between whole randomized blocks.

From the repository root, with trusted builds of Ripsaw v0.5.7 and `ak` available,
choose a new output filename for each experiment.

```sh
python3 benchmarks/benchmark.py --ripsaw /path/to/ripsaw --ak bin/ak \
  --output /tmp/ak-pilot.jsonl --blocks 1
python3 benchmarks/report.py /tmp/ak-pilot.jsonl
python3 -m unittest discover -s bench
```

An offline smoke run needs neither executable.

```sh
python3 benchmarks/benchmark.py --strategies direct,fixed2 --cases mixed,wait \
  --output /tmp/ak-controls.jsonl
```

The default runs all four cases and eight arms in one paired block. Select a
comma-separated subset with `--cases` or `--strategies`. Use `--blocks 30` for
a longer pilot after checking load. Record the power mode and competing work
separately. Keep binaries and scripts fixed during a run.

Each trial uses a private temporary directory under `/tmp`, a minimal child
environment and a 12-second deadline for the workload. Each managed trial
starts a fresh foreground pool with the same settings, checks its PID, CPU
budget (2), live limit (2), sample interval (50 ms) and disk policy (observe),
then stops it. Host idle feedback stays enabled. Linux cgroups are disabled in
this comparison. Startup of the pool and probe occurs outside the timed batch.
This clears scheduler history between trials but leaves OS caches and upstream
within-trial learning intact. The driver never changes the shared pool.

## Inputs

| Case | Fixed arrivals | Probe period |
| --- | --- | --- |
| `mixed` | Two roots at 0 ms. One requests three compression threads × 120 rounds. The other requests two × 60 and waits 70 ms. | 2 ms |
| `fanout` | Root A sends ten single-thread jobs of 60 rounds at 0 ms. B sends one round at 40 ms. | 2 ms |
| `wait` | One process sleeps for 1,100 ms. | 10 ms |
| `locks` | Two roots each request both resources as separate commands. Each tries a nonblocking file lock and holds it for 100 ms, or exits 75 on contention. | 1 ms |

One round compresses and decompresses 256 KiB and checks the result.
Concurrency means requested lanes. CPU time and process peak RSS are recorded
separately. Each probe round-trips 32 KiB from an independent process. The
100 planned probe arrivals use fixed offsets even if earlier probes run late.
Latency includes any backlog. This samples a fixed opening interval that can be
shorter or longer than the batch.

* `direct` launches each request when due. `fixed1`, `fixed2` and `fixed4` bound
  the number of simultaneous commands through a local FIFO executor.
* `stock` uses one Ripsaw project. `session` maps each root to a project. For
  `locks`, both use the same per-resource job labels and `--max-job 1`.
* `ak` submits the same Python commands using explicit trusted pool access,
  project and session IDs, and `--lock` for the contention case. This exercises
  the general command path. Cargo and Playwright require separate checks.
* `ak_session` adds `--group-by=session` for non-locking tasks. In the
  contention case both AgentKernel arms use the same named lock policy.
  Compare this arm with both `ak` and native `session` before attributing a
  difference to the adapter.

## Read the results

The first JSONL line records inputs, settings, tool digests and machine class.
Subsequent lines contain a trial in scheduled job order and its 100 probe
latencies. Both case order and arm order within each case are randomized in
each block with `--seed` (default 421). The report validates the complete
case × arm × block matrix. Keep a failed run intact and start a new file if an
infrastructure error interrupts it.

All elapsed times use the host's monotonic clock. A job's `offset_ms` is its
ready time. `dispatched_ms` is when the driver begins launching the client.
`entered_ms` is the payload marker after interpreter startup. `wait_ms` ends
there, so it includes queueing and process creation. `finished_ms` marks payload
completion and `exited_ms` includes waiting for the client. The managed arms
also match the payload's run ID to the private pool trace. The separate
`pool_queue_launch_ms` spans receipt to process launch using the backend's
millisecond wall clock. Check `arrival_windows` before treating the mixed
submissions as a same-window burst. `starts_before_sample` counts launches
before the first sample following the first launch. A negative sample balance
is scheduler debt. It does not measure host-wide pressure.

`by_arm` reports completion counts and failures. Any incomplete arm loses its
timing comparison for that case, including fast lock conflicts, missing
admissions and timeouts. A successful command counts as one original unit.
Throughput uses completed units per minute of batch duration. Positive
`ak_minus_baseline` means a larger value for `ak`. The same sign convention
applies to `ak_session_minus_baseline`. Lower time is better and
higher throughput is better. Probe P95 differences are always in milliseconds.
Other differences use percentages unless the baseline time falls below 1 ms.

The estimator uses the median of paired block changes. For the single B request
per fanout trial it compares nearest-rank P95 across blocks. At two or more
blocks the report supplies a 95% bootstrap interval from 2,000 resamples of
whole paired blocks. Small pilots have little precision. Point guardrails flag
throughput losses over 5%, fanout batch regressions over 5% and large-root
regressions over 10%. They do not certify a policy. Check failures and compare
against every applicable strong baseline before drawing conclusions.

## Native package workloads

For an independent fanout workload, the optional `--suite` and `--binary`
flags replace the compression payload with an existing **trusted** Go test
binary. This uses the same 10-to-1 schedule. Each heavy request runs one
predeclared test multiple times. The small root executes a short test once.
The harness verifies the expected count of passing tests in addition to the
exit status. It sets `GOMAXPROCS=1` for each test binary. A 30-second deadline
applies to the batch and 5 seconds to an individual Go test process.

| Suite | Package and source | Background test × repeats | Small test |
| --- | --- | --- | --- |
| `agentkernel` | This repository, `./packages/cli/internal/replay` | `TestFiniteQueuesDrain` × 3 | `TestWindowAccounting` |
| `ripsaw` | [Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/internal/pool) | `TestMemorySimultaneousSubmissions` × 500 | `TestMemoryNeedOptional` |
| `sync` | [x/sync v0.25.0](https://github.com/golang/sync/tree/1f920df1e8fcf601d1aaf0f2ea500e1d2ccce105/singleflight) | `TestDoDupSuppress` × 5 | `TestDo` |

Use Go 1.26+ for the three-package comparison. The recorded trials use a
niceness increment of 8 for the driver and all descendants. Run these from the source
checkout with `RIPSAW_SRC` and `SYNC_SRC` pointing to the pinned separate
trees. No source checkout is modified. The main Go module stays unchanged.

```sh
out="$(mktemp -d)"
go test -c -trimpath -buildvcs=false -o "$out/agentkernel.test" ./packages/cli/internal/replay
(cd "$RIPSAW_SRC" && go test -c -trimpath -buildvcs=false -o "$out/ripsaw.test" ./internal/pool)
(cd "$SYNC_SRC" && go test -c -trimpath -buildvcs=false -o "$out/sync.test" ./singleflight)
for suite in agentkernel ripsaw sync
do
  nice -n 8 python3 benchmarks/benchmark.py --cases fanout --suite "$suite" \
    --binary "$out/$suite.test" --ripsaw bin/ripsaw --ak bin/ak \
    --strategies direct,fixed2,fixed4,stock,session,ak,ak_session \
    --output "$out/$suite.jsonl" --blocks 30 --seed 2701
done
```

Here `wait_ms` is readiness to **entry into the common measurement wrapper**.
It excludes native binary initialization. Completion time includes that
initialization and all test repetitions. CPU time includes the measured child
and the wrapper. RSS is the larger of the two peak readings. Work within one
command counts as one original workload unit for throughput. Compare arms
within a package only. Prebuilt tests do not measure compilation speed.

The raw `tests_passed` field counts the matched PASS lines. Summaries
reject incorrect counts in successful commands. A native batch timeout
stops the campaign before another arm starts. `small_received_last` counts
trials where the small request received the eleventh backend ID in its
private pool. A planned offset does not fix the actual arrival rank.
`small_entered_before_last_background_exit` counts cases where at least one
background client had not yet returned when the small wrapper began.
`small_response_p95_ms` includes the small test and the client's exit.
No trial is selected on its observed order.

## Recompute recorded results

`report.py` accepts plain JSONL or a gzip-compressed file ending in `.gz`.
For example, `python3 benchmarks/report.py benchmarks/results/pilot-darwin-arm64.jsonl.gz`
reconstructs the development pilot. Consult [measured outcomes](../docs/benchmarks/evaluation.md)
for the client revision, failed launches, host conditions and comparison limits.

## Agent shell runners

[agents.py](agents.py) starts two independent Node processes using the actual
local command-execution functions from Pi and Qwen Code. It uses prepared,
trusted source trees and performs no package installation. Set `PI_SRC` to
a Pi tree with its workspace dependencies already present and `QWEN_SRC` to
a Qwen Code tree with the core package built. The recorded run used Node
24.7.0, native TypeScript support and these entrypoints.

- Pi 1.4.0, [createLocalBashOperations](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/tools/bash.ts)
  through the checkout's source resolver.
- Qwen Code core 0.30.9, [ShellExecutionService.execute](https://github.com/QwenLM/qwen-code/blob/main/packages/core/src/services/shellExecutionService.ts)
  through the locally built JS module, with the ordinary child-process path.

```sh
python3 benchmarks/agents.py --pi "$PI_SRC" --qwen "$QWEN_SRC" \
  --ak bin/ak --ripsaw bin/ripsaw
python3 benchmarks/agents.py --pi "$PI_SRC" --qwen "$QWEN_SRC" \
  --ak bin/ak --ripsaw bin/ripsaw --pool-binary bin/ak-pool
```

The participants have temporary homes, a small explicit environment and
a fresh private server. Each runner inspects the same pool, one takes a
named resource, and the other waits. The driver cancels only the waiter,
checks the holder remains active, then releases it. A second run swaps the
roles. In the optimized variant, each runner also makes a checked interactive
request using the attached transport. The second one executes while the
first client's unrelated lock remains held. The driver requires both
attached starts in the final status.
The command strings in [agent-client.mjs](agent-client.mjs) are fixed
test input. This check does not load an agent conversation, call a model,
modify launcher permissions or test the clients' full interactive UIs. The
[recorded run](results/agent-runners-darwin-arm64.json) includes the exact
entry-file digests. The links above identify the upstream APIs and may move.
