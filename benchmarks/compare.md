# Paired foreground and throughput comparison

Run from a checkout with Python 3.9+, the trusted CLI, the pinned Ripsaw
client and the optimized pool. The driver starts a disposable foreground
pool for every managed trial and does not touch the user's normal pool.
It launches only the fixed local [workloads](work.py). A trial includes a
separate [probe process](probe.py), two or more simultaneous jobs in some
cases, and no network work. Start with a single block. For the exact CI command suite, use `make perf BLOCKS=3`
after `make setup`. This also runs the [two-session Git and gofmt fixture](tools/README.md).
Set `MEASUREMENTS` to a new directory for each repeat.

```sh
make setup
python3 benchmarks/compare.py --ak bin/ak --ripsaw bin/ripsaw \
  --pool-binary bin/ak-pool --cases mixed,fanout,wait,locks,stream,interact \
  --stock-sample-ms 50 --candidate-sample-ms 100 --tuned-sample-ms 200 \
  --interactive --candidate-serve-flag=--ak-interactive=true --candidate-serve-flag=--ak-nice=8 \
  --blocks 1 --output /tmp/ak-smoke.jsonl > /tmp/ak-smoke.json
python3 benchmarks/compare.py --report /tmp/ak-smoke.jsonl
```

Select 1 to 600 whole blocks. The raw output must be a new file. Standard output contains a JSON summary.
`--report` accepts JSONL and gzip-compressed JSONL, including the original
[schema 1 measurements](README.md). The new schema is `compare-v1`. The
manifest records the seed, machine class, process niceness, workload
definitions, binary and script digests, and all selected profile settings.
Keep the entire trace and record any other workload, thermal or power
conditions externally. A smoke test checks instrumentation only.

## Controls

The default arms are `direct,stock,tuned,candidate`. Each arm receives the
same scheduled inputs. Pool settings default to 2 CPU units, 2 live tasks,
50 ms samples, disk observation, session accounting and no cgroup controller.
Change the common budget with `--cpus`, `--max-live` and `--sample-ms`.
Neither a CPU estimate nor the live count caps the worker threads inside a
command.

| Arm | Client and server | Host idle feedback |
| --- | --- | --- |
| `direct` | Original unwrapped command | No pool |
| `fixed1`, `fixed2`, `fixed4` | Local FIFO with a fixed number of active commands | No pool |
| `stock` | Ripsaw, a project per root | Enabled |
| `tuned` | Same Ripsaw, same mapping and hard live count | Disabled to isolate the admission cost of the host idle gate |
| `tune50`, `tune100`, `tune200`, `tune500` | Stock with the named sampling interval in ms | Disabled |
| `tuned_fg` | Give the final interactive command a separate stock project while keeping every other label the same | Disabled |
| `candidate` | Current `ak`, session grouping, supplied `--pool-binary` or stock Ripsaw | Enabled with custom pool, otherwise disabled |
| `alternate` | Same candidate server and client, optionally use `--alternate-ak` | Same as candidate |
| `previous` | Prior `ak` from `--previous`, stock pool, session grouping by default | Enabled |

Set `--candidate-host-idle=true` or `false` explicitly when comparing
feedback policies. The default candidate without `--pool-binary` is a
stock-backend compatibility control. With an optimized server the candidate
normally uses the attached protocol. Every managed arm uses the original
`--ripsaw` client for stock operations. The driver checks the actual private pool
identity, version, limits, disk mode, accounting and host idle field after
at least one host reading, then starts timing. It records the final counters
after the clients return. These snapshots stay outside the hot path. A
fresh pool clears retained scheduler history, while OS caches and learning
within that trial remain.

Use `--strategies` for a subset of arms. Supplying `--previous` or
`--alternate-ak` automatically adds that arm unless `--strategies` is set.
Use `--previous-group-by=project` to reproduce the prior project-level
choice. `--candidate-group-by` applies to both new client arms. Lock tests
always use the same per-resource labels and equivalent native caps.
Use `--alternate-flag=--transport=cli` to isolate the older submission path
when supported. The repeatable `--candidate-flag` and `--alternate-flag` take
one long argument each. `--candidate-serve-flag` accepts an `--ak-*` setting
for both candidate server instances. To isolate a policy, give `alternate`
a complete replacement set with `--alternate-serve-flag`. For instance,
repeat the interactive permission but set `--ak-nice=0` on that server.
Only supply non-sensitive options.
Their exact values are stored in the manifest.

Select settings on separate exploratory runs. To screen the stock sample
interval, use `--tuned-sample-ms`. The corresponding `--stock-sample-ms`
also applies to the previous arm, and `--candidate-sample-ms` applies to
both new client arms unless `--alternate-sample-ms` is specified. Use
that option to compare two sampling periods on the same binary within
one paired block. Freeze all choices and a new seed before running
the final blocks. “Tuned” names a configuration. It does not establish
that a particular host has no faster configuration.

## Arrivals and observations

- `mixed`, `fanout`, `wait` and `locks` reuse the exact original schedules
  and payloads. They form the default case set.
- `stream` repeats the two mixed arrivals at 0, 200, 400 and 600 ms.
  Arrivals continue even when an earlier pair is still queued.
- `interact` sends four 2-lane, 90-round requests from A, B, A and B at
  time zero. At 100 ms, B sends one short single-lane request. The
  `--interactive` experiment marks only the last **candidate** request
  and requires `--candidate-serve-flag=--ak-interactive=true`. The alternate
  arm remains unmarked even when the same server permits a preference.

All jobs retain their original work checks. Each managed payload must map
to a distinct observed pool start. `wait_ms` spans scheduled readiness to
entry into the payload after process and interpreter startup.
`pool_queue_launch_ms` is a distinct backend wall-clock interval. The two
clock domains are never subtracted from one another. A short request's
response time includes its execution and client exit. Report the fraction
of trials where the short request was actually received last. Never filter
by arrival order. `overlap_ms` is the union of periods when at least two
payloads are live, including declared waits. It does not imply CPU usage.

The independent probe repeatedly round-trips 32 KiB through zlib on a fixed
schedule. Late arrivals accumulate delay against their original deadlines.
All latency samples are retained in `probe_ms`. At least the original first
100 scheduled events are measured, then as many as required through the
last observed client exit. Different durations can have different counts.

| Window | Included scheduled events |
| --- | --- |
| `opening` | First 100 events, even if the batch returns sooner |
| `full` | All scheduled from readiness until the last return, end exclusive |
| `busy` | Scheduled inside at least one observed payload interval, end exclusive |
| `late` | Full window after the first 100 events, when available |

Check the counts in `median_full_n`, `median_busy_n`, `median_opening_busy_n`,
`busy_blocks` and `opening_busy_blocks`. The late percentile is reported
only if every block has late samples. Comparisons with missing busy coverage
fail the corresponding guardrail. The opening statistic provides continuity,
but may reflect startup alone. Full and busy measurements are primary.
These probes approximate local responsiveness. They do not measure an IDE.

## Decisions

The driver randomizes the workload and arm order in every block. It rejects
duplicate, missing and truncated trial matrices. A setup failure writes a
tombstone and stops the run. A managed job failure is recorded, disqualifies
the whole arm for that case and produces a nonzero driver exit after the
summary. A failed direct or fixed-width control is also excluded from
timing comparisons. Any such failure other than the expected lock
conflict makes the driver exit nonzero. Never combine partial campaigns.

Report successful original commands per minute of total batch time.
`candidate_minus_baseline` and `alternate_minus_baseline` are paired changes
from each complete control. Higher throughput and lower durations are
better. Per-block foreground P95s use the nearest-rank definition. The
comparison uses the median paired change for these values and other batch
metrics. The one short job in fanout or interact yields one observation per
block, so compare the two P95s **across** blocks for its entry and response.
Intervals use 2,000 bootstrap resamples of whole paired blocks. A single
block has no confidence interval.

`guardrails` is a point-estimate screen. `guardrails_ci95` requires the
adverse end of the measured 95% interval to meet the same limit. Reject
loss of useful throughput above 5%, batch slowdown above 5%, background
completion slowdown above 10%, or a rise above 5% in full and busy P95
or small-job wait and response P95. Decisions precede display rounding.
For near-zero times, use an absolute
0.05 ms tolerance instead. The probe threshold is a baseline median below
1 ms or a zero denominator. Other duration comparisons use the legacy rule
when any baseline is below 1 ms. Check units on each reported delta.
Do not claim a win over tuned stock unless the throughput interval excludes
zero in the favorable direction and the relevant service and foreground
constraints hold. Also report direct and original-profile outcomes.

## Recorded Darwin runs

Use the JSONL header as the source for exact tool hashes, flags and arm
order. The server, CLI and stock comparison binary used Go 1.26.12. The
driver used Python 3.9.6 on Darwin 27.2.0 arm64. Linux cgroups were off,
disk mode was observe, each server logged trace timing and the workers and
probe inherited nice +8. Shell `nice` accepts a relative adjustment, so
check the resulting header if your shell is already running at lower priority.
The workload below starts each client separately.

| Case | Blocks | Seed | Profiles in shuffle input order |
| --- | ---: | ---: | --- |
| Stock calibration, mixed and stream | 20 | 729481 | direct, tune50, tune100, tune200, tune500 |
| Initial overlap pilot | 480 | 127091 | direct, tuned, candidate, previous, stock, tune100 |
| Final mixed | 480 | 327091 | direct, tuned, candidate, previous, stock, tune100, alternate |
| Fanout | 100 | 127092 | direct, tuned, candidate, previous, stock |
| Interactive | 100 | 127093 | direct, tuned, candidate, tuned_fg, stock |
| Stream | 60 | 127094 | direct, tuned, candidate, stock, tune100 |
| Wait and locks | 30 | 127095 | direct, tuned, candidate, stock |
| Git and gofmt calibration | 20 | 125346 | tune50, tune100, tune200, tune500 |
| Git and gofmt | 120 | 125347 | direct, stock, tuned, candidate |

The stock calibration selected 200 ms by median completed commands per
minute for mixed, and 500 ms for stream. Use 200 ms for the remaining
synthetic controls. A second calibration chose 500 ms for Git and gofmt.
Use `benchmarks/tools/checks.py` for the latter. Keep the original client in
project grouping on mixed and session grouping on fanout.

To reconstruct the previous CLI from source, build the earlier checkout
at [`f2f5bd813`](https://github.com/xxwtiancai/AgentKernel/commit/f2f5bd81329d1af18464a9eaa71c77983d877ccf) using the following command from its root. The previous
release binary hash starts with `bb66a964805d` on this toolchain. The
initial pilot used the earlier development build instead.

```sh
CGO_ENABLED=0 go build -trimpath -buildvcs=false \
  -ldflags="-s -w -X main.version=v0.1.0-rc.1" -o bin/ak ./cmd/ak
```

Set `PREVIOUS` to that earlier CLI's absolute path. For the historical RC1
comparison, use a disposable checkout of `116baf148` and the command
below. Running it on main measures newer code. Start an experiment only
on a machine you can load for the duration.

```sh
make setup VERSION=v0.2.0-rc.1
nice -n 8 python3 bench/compare.py --ak bin/ak --pool-binary bin/ak-pool \
  --ripsaw bin/ripsaw --previous "$PREVIOUS" --previous-group-by project \
  --cases mixed --blocks 480 --seed 327091 \
  --strategies direct,tuned,candidate,previous,stock,tune100,alternate \
  --stock-sample-ms 50 --candidate-sample-ms 100 --tuned-sample-ms 200 \
  --candidate-host-idle=true --candidate-serve-flag=--ak-interactive=true \
  --candidate-serve-flag=--ak-nice=8 --interactive \
  --alternate-serve-flag=--ak-interactive=true --alternate-serve-flag=--ak-nice=0 \
  --output /tmp/ak-mixed.jsonl > /tmp/ak-mixed.json
```

The 480-block pilot used the implementation from [`b934b2bce`](https://github.com/xxwtiancai/AgentKernel/commit/b934b2bced4a4ef9acfaa6616a187679848ae7ab). It measured
+2.73% throughput over tuned stock [+1.80%, +3.89%], and −3.35%
[−4.29%, −2.08%] against direct. Regression tests then exposed two
control-plane issues. Status reads could extend server life, and failed
execs could spend the interactive turn. The final build fixes both and
holds initial same-root borrowing until an actual CPU reading. The two
studies have distinct client and server hashes. They are kept separate.

The RC1 runtime sources are present at [`ef5d919f2`](https://github.com/xxwtiancai/AgentKernel/commit/ef5d919f2c09c8db0947250ed1d06999f753e221), with the verification
recipe and timed drivers at [`116baf148`](https://github.com/xxwtiancai/AgentKernel/commit/116baf1485a8618a368221956dc05313b8d07768). Trace headers identify the actual
artifacts. Analysis is deterministic on the recorded data. The exact
timing of a new run is not reproducible on demand.

### Follow-up studies

The first sustained run compared 100 ms sampling with 500 ms tuned
stock. A follow-up fixed both servers at 500 ms and retained the 100 ms
configuration within the same blocks. The four arms in order were
`direct,tuned,candidate,alternate`, 300 blocks, seed 774031. Use
`--candidate-sample-ms 500 --alternate-sample-ms 100` and keep the
same nice increment of 8 on both. No extra priority was requested for
any job in this scenario.

The receipt correction in [`dc891ccce`](https://github.com/xxwtiancai/AgentKernel/commit/dc891ccce3a81e4c04639460d123aea373208f0f) handles a disk warning before the
acceptance frame. To build the recorded revision, use a disposable checkout of `dc891ccce`. The next comparison uses the three binaries from the
v0.2.0-rc.2 macOS runtime. Keep the candidate at 200 ms and no additional
niceness for every workload. Use the following fixed input orders,
with 200 ms stock except for the 500 ms stream control.

| Case | Blocks | Seed | Profiles |
| --- | ---: | ---: | --- |
| mixed | 600 | 839701 | direct, tuned, candidate, alternate |
| fanout | 120 | 839702 | direct, tuned, candidate, alternate |
| interact | 120 | 839703 | direct, tuned, candidate, tuned_fg |
| stream | 120 | 839704 | direct, tuned, candidate, alternate |
| wait,locks | 30 | 839705 | direct, tuned, candidate, alternate |

```sh
make setup VERSION=v0.2.0-rc.2
AK_BENCH_PROGRESS=1 nice -n 8 python3 bench/compare.py \
  --ak bin/ak --ripsaw bin/ripsaw --pool-binary bin/ak-pool \
  --strategies direct,tuned,candidate,alternate --cases mixed --blocks 600 --seed 839701 \
  --candidate-host-idle=true --interactive --tuned-sample-ms 200 \
  --candidate-sample-ms 200 --alternate-sample-ms 100 \
  --candidate-serve-flag=--ak-nice=0 --candidate-serve-flag=--ak-interactive=true \
  --alternate-serve-flag=--ak-nice=8 --alternate-serve-flag=--ak-interactive=true \
  --output /tmp/ak-rc2-mixed.jsonl > /tmp/ak-rc2-mixed.json
```

The longer Cargo/Chromium follow-up and the 300-block stream comparison
used v0.2.0-rc.1. Compare the exact binary digests in the headers. The
disk regression tests exercise the subsequently changed path directly.

To check whether the 500 ms setting from the earlier stream test
transferred to mixed, we used 160 blocks and seed 888417 with the
v0.2.0-rc.2 binaries. Keep the arm order above, make the candidate
500 ms / nice increment 8 and the alternate 200 ms / nice increment
0. Tuned stock retains the original 200 ms choice. The [delay study](experiments/README.md)
used a distinct experimental server. Its code is excluded from both
released backend builds.
