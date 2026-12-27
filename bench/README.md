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
  Count which recipe enters first. The [integration tests](../integration/test_auto.py)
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
python3 bench/handoff.py --base /path/to/old/ak --candidate bin/ak \
  --slots 2 --blocks 60 --seed 619403 --output /tmp/ak-handoff.jsonl
python3 bench/handoff.py --report /tmp/ak-handoff.jsonl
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
python3 bench/benchmark.py --ripsaw /path/to/ripsaw --ak bin/ak \
  --output /tmp/ak-pilot.jsonl --blocks 1
python3 bench/report.py /tmp/ak-pilot.jsonl
python3 -m unittest discover -s bench
```

An offline smoke run needs neither executable.

```sh
python3 bench/benchmark.py --strategies direct,fixed2 --cases mixed,wait \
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
| `agentkernel` | This repository, `./internal/replay` | `TestFiniteQueuesDrain` × 3 | `TestWindowAccounting` |
| `ripsaw` | [Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/internal/pool) | `TestMemorySimultaneousSubmissions` × 500 | `TestMemoryNeedOptional` |
| `sync` | [x/sync v0.25.0](https://github.com/golang/sync/tree/1f920df1e8fcf601d1aaf0f2ea500e1d2ccce105/singleflight) | `TestDoDupSuppress` × 5 | `TestDo` |

Use Go 1.26+ for the three-package comparison. The recorded trials use a
niceness increment of 8 for the driver and all descendants. Run these from the source
checkout with `RIPSAW_SRC` and `SYNC_SRC` pointing to the pinned separate
trees. No source checkout is modified. The main Go module stays unchanged.

```sh
out="$(mktemp -d)"
go test -c -trimpath -buildvcs=false -o "$out/agentkernel.test" ./internal/replay
(cd "$RIPSAW_SRC" && go test -c -trimpath -buildvcs=false -o "$out/ripsaw.test" ./internal/pool)
(cd "$SYNC_SRC" && go test -c -trimpath -buildvcs=false -o "$out/sync.test" ./singleflight)
for suite in agentkernel ripsaw sync
do
  nice -n 8 python3 bench/benchmark.py --cases fanout --suite "$suite" \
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
For example, `python3 bench/report.py bench/results/pilot-darwin-arm64.jsonl.gz`
reconstructs the development pilot. Consult [measured outcomes](../docs/evaluation.md)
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
python3 bench/agents.py --pi "$PI_SRC" --qwen "$QWEN_SRC" \
  --ak bin/ak --ripsaw bin/ripsaw
python3 bench/agents.py --pi "$PI_SRC" --qwen "$QWEN_SRC" \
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
