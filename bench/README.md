# Local comparison harness

This diagnostic sends the same scheduled work through several launch paths. It
measures real subprocesses and a separate foreground probe. The payloads are
synthetic. They cannot establish IDE responsiveness, performance on a project,
or the value of the offline scheduling policies.

## Run

Use Python 3.9+ on macOS or Linux. Only the Python standard library is needed.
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
