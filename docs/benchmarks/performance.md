# Performance of the optional pool

[简体中文](performance.zh-CN.md) · [Reproduce](../../benchmarks/compare.md) · [Raw observations](../../benchmarks/results) · [Original evaluation](evaluation.md)

## RC2 package check

`v0.2.0-rc.2` corrects an early disk-space notice that could precede the
acceptance receipt. The client stays connected and still requires a real
receipt. Tests cover queued cancellation and a single start after release.
The three measured executables match the [native package digests](../../benchmarks/results/runtime-v0.2.0-rc.2-darwin-arm64.json).
For the corresponding public source see the [revision map](../provenance.md).
The [current source](../progress.md) includes later changes.

This run holds the candidate at **200 ms with no additional niceness**.
Stock retains its independently selected period, 200 ms for the two-job
burst and 500 ms for the sustained stream. Both managed arms have two
estimated CPU units and two live slots. Results from other settings and
earlier builds are kept separate.

<p align="center">
  <a href="../assets/intervals.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/intervals.svg">
      <img src="../assets/intervals.svg" width="100%" alt="Paired changes and 95% confidence intervals against tuned Ripsaw. Both foreground intervals span the 5% limit.">
    </picture>
  </a>
</p>

Dots show changes relative to tuned stock. Lines show 95% confidence
intervals from 2,000 bootstrap resamples of paired blocks. Left of zero
means a decrease and right means an increase.

[600 paired blocks of two simultaneous commands](../../benchmarks/results/rc2-mixed-darwin-arm64.jsonl.gz)
completed all 4,800 invocations. The optimized server overlapped both
commands in 600/600 batches. The table shows medians across blocks.
Latencies are in milliseconds. The two probe columns use a P95 within
each batch before taking a median.

| Profile | Commands/min | Elapsed | Max queue | Full probe P95 | Payload P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct | 404.97 | 296.32 | — | 3.341 | 3.605 |
| Tuned stock | 368.09 | 326.01 | 18 | 3.283 | 3.696 |
| Optimized, 200 ms / +0 | 398.00 | 301.51 | 2 | 3.468 | 3.752 |
| Optimized, 100 ms / +8 | 394.58 | 304.12 | 2 | 3.385 | 3.758 |

- Paired throughput changed **−1.73%** [−2.72%, −0.20%] against direct and
  **+7.65%** [+6.26%, +8.72%] against tuned stock. Both intervals fit
  the 5% throughput budget.
- Foreground latency missed the predeclared threshold. Against tuned
  stock, full P95 rose **6.18%** [+1.31%, +13.22%] and payload P95 rose
  **6.02%** [−0.63%, +11.66%]. Against direct the point changes were
  +7.18% and +7.25%. The difference between the two full-window table
  entries was only 0.185 ms, but the percentage limit still applies.
- In these same blocks the 100 ms / +8 arm gained 5.77% throughput
  over tuned stock with +6.11% full P95 and +2.94% payload P95.
  The higher niceness did not remove the full-window miss. The
  independent probe and the explicitly managed interactive check
  measure separate outcomes.

### Session competition under the same settings

- [10-to-1 fanout](../../benchmarks/results/rc2-fanout-darwin-arm64.jsonl.gz)
  completed all 5,280 jobs in 120 blocks. Against tuned stock, the
  small session's entry P95 fell **from 356.64 to 145.23 ms**, a change
  of −59.28% [−62.56%, −53.19%]. Return P95 fell from 374.51 to
  167.72 ms. The heavy root and whole batch finished 9.37% sooner.
  Throughput rose 10.33% [+6.49%, +12.83%]. Full probe P95 changed
  −1.94% [−7.56%, +0.62%] and payload P95 +0.09% [−5.47%, +6.05%].
  The short request arrived last on 63/120 optimized and 60/120
  tuned trials. It entered before the final background exit in every
  trial. Unlimited direct work finished the batch sooner but had a
  17.55 ms median full probe P95 versus 1.94 ms on the optimized pool.
- [Explicit interactive checks](../../benchmarks/results/rc2-interactive-darwin-arm64.jsonl.gz)
  completed all 2,400 jobs across 120 blocks. Against the ordinary
  per-root tuned control, return P95 fell **from 636.34 to 309.07 ms**,
  down 51.43% [−59.46%, −36.08%]. Throughput rose 8.69%
  [+7.31%, +12.21%]. Background completion took 3.46% longer
  [−0.11%, +5.88%]. Full probe P95 changed +1.05% [−4.53%, +4.84%]
  and payload P95 −4.12% [−10.74%, +2.44%]. The short request actually
  arrived last in 118/120 optimized and 120/120 trials of each tuned
  control. All observations were retained.
- A separate native foreground account achieved a 407.57 ms return
  P95. The optimized result changed −24.17% [−35.91%, +4.14%] against
  that stronger control. The interval includes zero. Unrestricted
  direct execution returned the check in 204.46 ms at P95.

### Sustained arrivals and contention

- [Four successive pairs](../../benchmarks/results/rc2-stream-darwin-arm64.jsonl.gz)
  completed all 3,840 commands across 120 blocks. At 200 ms the optimized
  pool gained 7.90% throughput [+1.65%, +10.47%] over 500 ms tuned stock
  but missed the foreground threshold. Full and payload probe P95 rose
  13.92% and 13.75%. Compared with unrestricted direct work it lost
  32.70% throughput and reduced full P95 by 38.30%. The independent
  comparison with both servers at 500 ms is retained below. Sampling
  also controls how soon the server can notice pressure changes.
- In [30 paired wait and lock blocks](../../benchmarks/results/rc2-limits-darwin-arm64.jsonl.gz)
  the 1.1 s wait cost 1.09% [0.19%, 2.21%] over direct. All three
  managed arms completed 120/120 conflicting writes apiece. Direct
  completed 64, and 56 returned a conflict. Named locks cost 9.69%
  throughput [−15.29%, −3.15%] against tuned stock. Use them for
  exclusivity and the additional cross-restart guard.
- The 200 ms release arm completed **4,230/4,230** original commands.
  Improvements in short-session waiting and throughput cannot establish
  a universal bound on independent foreground latency. If latency under
  saturation is the primary constraint, `ak serve --ak-burst=false`
  keeps the strict host-idle check and may serialize work again.

### Does the longer interval transfer to a short burst?

A [separate 160-block comparison](../../benchmarks/results/rc2-burst-500-darwin-arm64.jsonl.gz)
tested the same release at 500 ms with a nice increment of 8. All 1,280
original commands completed. Against 200 ms tuned stock, throughput rose
13.89% [+8.74%, +19.97%]. Full P95 also rose 10.79%
[+1.87%, +24.18%] and payload P95 14.19% [+4.28%, +22.42%]. The 200 ms
arm with no added niceness in these blocks gained 9.29% throughput but
increased full P95 by 12.56%. Neither met the foreground limit. The
longer interval's sustained results do not transfer reliably to this
short burst. The highest throughput estimate alone would misrepresent
the tradeoff.

### Testing a delay between launches

A [separate development experiment](../../benchmarks/experiments/README.md)
tried an 8 ms minimum interval before the first extra background grant.
The client, job arrivals and foreground workload were unchanged. It held
a launch in 37 of the [80 blocks](../../benchmarks/results/spacing-study-darwin-arm64.jsonl.gz).
Compared with immediate starts, full P95 changed −7.02%
[−25.68%, +2.23%], payload P95 −12.88% [−25.34%, +2.67%] and throughput
−0.001% [−6.71%, +5.16%]. The probe intervals included zero, and the
delayed variant's throughput was 6.24% below direct, outside the point
limit. The candidate was rejected. No extra timer or gap flag ships.

## Earlier release and independent controls

The following measurements used `v0.2.0-rc.1`. They include the original
`v0.1.0-rc.1` archive as a contemporaneous control, the real tool studies
and the basis for the tuning choices. Keep the input hashes and timing
estimates separate across versions.

### Two simultaneous commands

**The first optimized build delivered 3.11% more completed commands per minute
than tuned stock** on this burst, with a paired 95% interval of +2.13%
to +4.41%. Relative to direct execution the estimate was **−4.08%**
[−5.01%, −2.85%]. The 5% throughput screen passed by point estimate.
Its lower confidence bound missed by 0.01 percentage points.

[480 complete randomized blocks](../../benchmarks/results/balanced-mixed-darwin-arm64.jsonl.gz)
on a 10-logical-CPU Apple silicon Mac with 32 GiB RAM. All **6,720 commands**
completed. Each row reports medians across the 480 batches. Queue is the
larger of the two backend queue-to-launch intervals in each batch. All
durations are in milliseconds. Probe values are medians of batch P95s.

| Profile | Commands/min | Elapsed | Queue | Payload overlap | Full P95 | Payload P95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Direct | 422.29 | 284.16 | — | 155.00 | 4.421 | 5.142 |
| Previous CLI v0.1.0-rc.1, strict stock | 220.67 | 543.80 | 249 | 0 | 2.263 | 2.447 |
| Strict stock, per-root projects | 228.12 | 526.03 | 244 | 0 | 2.263 | 2.487 |
| Tuned stock, 200 ms | 394.53 | 304.16 | 7 | 155.01 | 4.232 | 5.108 |
| Tuned stock, 100 ms | 394.17 | 304.44 | 7 | 156.44 | 4.261 | 5.123 |
| Optimized, no nice increment | 408.33 | 293.88 | 2 | 156.95 | 4.287 | 5.223 |
| Optimized, nice increment 8 | 406.25 | 295.38 | 2 | 154.92 | 4.218 | 4.990 |

- The optimized pool overlapped work in 480/480 trials. The previous
  release and strict native pool each did so in 0/480. Each candidate
  trial began at zero observed host idle and needed one additional
  admission. All 960 launches used the attached path. All 960 background
  priority adjustments succeeded. Paired throughput increased 84.27%
  [+82.36%, +86.41%] over the previous release in this experiment.
- Tuning stock recovers most of the loss. Relative to 200 ms tuned stock,
  the full probe P95 changed **+2.10%** [−4.95%, +8.86%] and payload
  P95 changed **+2.52%** [−6.42%, +11.37%]. Both point estimates are
  within 5%. The intervals permit larger regressions. Relative to direct,
  the changes were −3.90% [−8.03%, +2.40%] and +0.98% [−5.82%, +8.99%].
  Paired estimates are calculated within blocks, so dividing two table
  entries can give a different magnitude or even sign.
- **The strict profiles kept the independent probe more responsive.**
  Full P95 rose from 2.26 to 4.22 ms when switching from the previous
  release to the balanced profile. If single-task latency under saturation
  matters more than overlap, retain the strict host-idle gate. A 5%
  foreground guarantee relative to that profile would be false.
- At the same 100 ms sampling interval the candidate gained 3.57%
  [+2.49%, +4.33%] over configured stock. Without the extra nice
  increment the optimized client still gained 2.88% [+1.60%, +4.91%]
  over 200 ms stock. Comparing nice +8 directly with no increment gave
  −0.21% [−1.29%, +1.02%] on throughput. There is no clear benefit
  from changing process priority alone.

### Session fairness and interactive response

In the [10-to-1 fanout](../../benchmarks/results/balanced-fanout-darwin-arm64.jsonl.gz),
A submits ten jobs at once and B becomes ready 40 ms later. **All 5,500
commands completed** across 100 blocks and five arms. The previous client
also used session grouping in this case. Time includes process startup.

| Profile | B entry P95 (ms) | B return P95 (ms) | B actually submitted last | Median batch (ms) |
| --- | ---: | ---: | ---: | ---: |
| Direct | 508.62 | 519.67 | No server | 405.64 |
| Previous CLI | 882.92 | 948.92 | 33/100 | 1,729.20 |
| Strict stock | 961.75 | 1,019.11 | 45/100 | 1,581.48 |
| Tuned stock | 1,080.17 | 1,119.25 | 53/100 | 996.34 |
| Optimized | 342.32 | 350.90 | 59/100 | 947.58 |

Against tuned stock B's entry P95 fell **68.31%** [−76.16%, −30.78%]
and return P95 fell 68.65% [−74.59%, −34.09%]. The heavy root finished
6.90% sooner [−8.81%, −3.09%]. Batch time changed −6.90%
[−8.85%, −3.09%], throughput +7.42% [+2.97%, +9.62%]. Full and payload
probe P95 changed −2.01% [−12.26%, +2.02%] and +0.06%
[−3.36%, +6.12%]. The wait target cleared the 25% threshold even at
the adverse confidence bound. The payload probe interval crossed 5%.

B entered before the last background exit in every trial of every arm.
No trial was filtered by arrival order. High external load affected the
tails. Direct execution let all eleven clients run without the two-slot
limit. Its batch completed faster at the cost of a 15.75 ms median
full-window P95 versus 1.70 ms on the optimized pool.
[Integration tests](../../tests/integration/optimized_test.go) separately hold the
only slot, confirm queue order and verify an unrelated project's first
turn and bounded interactive priority.

#### An explicit short check

In [100 more blocks](../../benchmarks/results/balanced-interactive-darwin-arm64.jsonl.gz),
four background commands from two roots arrive together. One root adds
a short check 100 ms later. Each managed arm received the check last
in 100/100 trials. All 2,500 commands completed. Only the optimized
request asked for the operator-authorized preference. The server lowered
priority for 400 of 400 background commands and none of the checks.

| Profile | Check return P95 (ms) | Checks entering before final background exit | Median commands/min | Full P95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Direct | 189.41 | 100/100 | 861.76 | 4.188 |
| Strict stock | 1,032.60 | 0/100 | 295.72 | 1.603 |
| Tuned stock | 594.06 | 5/100 | 497.99 | 2.340 |
| Tuned stock with a dedicated foreground project | 384.83 | 100/100 | 488.21 | 2.140 |
| Optimized | 308.02 | 100/100 | 526.83 | 2.239 |

- Against ordinary per-root tuned stock, return P95 improved **48.15%**
  [−54.61%, −40.76%] and throughput improved 5.21% [+3.43%, +6.65%].
  Background completion slowed by 8.49% [+5.11%, +10.75%]. The marked
  request can move ahead of ordinary jobs, so the last background exit
  and the last exit of the entire batch can change in opposite directions.
- Giving stock a separate account for the final request is a stronger
  latency control. The improvement shrank to **19.958%** [−40.44%,
  −5.11%], narrowly missing the 20% screen. Throughput rose 6.88%
  [+4.41%, +9.15%], and background completion time fell 6.44%
  [−7.88%, −4.21%]. Full and payload probe P95 changed +1.68%
  [−4.32%, +9.74%] and +4.52% [−0.74%, +12.33%].
- Unrestricted direct execution still returned this check fastest.
  Its full-window probe P95 was higher, and it did not enforce the two
  live slots.

### Two concurrent tool sessions

One session issues ten distinct Git code searches. Another runs gofmt
on ten different Go files. Each root waits for its own previous result.
The test checks the output of every command byte for byte. A separate
[stock calibration](../../benchmarks/results/checks/stock-sweep-darwin-arm64.jsonl.gz)
picked a 500 ms period. All **9,600 commands** across
[120 new blocks](../../benchmarks/results/checks/balanced-darwin-arm64.jsonl.gz)
were verified, including all 2,400 candidate receipts.

| Profile | Commands/min | Batch (ms) | Search stream (ms) | Format stream (ms) | Probe P95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct | 2,865.07 | 418.84 | 418.84 | 176.61 | 1.785 |
| Strict stock | 1,612.03 | 744.45 | 744.45 | 657.31 | 1.606 |
| Tuned stock | 1,715.60 | 700.53 | 700.53 | 412.30 | 1.676 |
| Optimized | 2,275.11 | 527.47 | 527.47 | 287.71 | 1.566 |

Paired throughput increased **26.54%** [+20.64%, +35.54%] over tuned
stock. The independent full-window P95 changed −7.73% [−13.65%, +0.74%].
Short, uncoordinated direct calls were faster. The optimized path lost
19.71% [−22.04%, −16.69%] to direct while providing supervision.
The external workload changed substantially over the run. The test
does not insert timing instrumentation inside Git or gofmt.

### Cargo and real Chromium workers

Cargo checks eight fresh crates offline with `-j2`. Playwright uses two
workers to run six local page interactions without artificial delays. The
[fixture](../../benchmarks/tools/README.md) checks new metadata files, report
counts, worker identities, run IDs and both terminal receipts. It keeps
the tools' original arguments. The probe covers the whole command pair,
with no separate payload-entry timestamps.

The [initial calibration](../../benchmarks/results/tools/study-initial-darwin-arm64.jsonl.gz)
retains two early Playwright exits on stock, one each at 50 and 200 ms.
Neither arm received a timing rank. A separate diagnostic reproduced a
missing-directory failure during recursive test discovery while a build
directory was being renamed. The original stderr was discarded, so the
two specific failures cannot be attributed definitively. The revised
fixture uses sibling workspaces under one shared endpoint and records a
sanitized error category. It passed all 80 trials of the
[fresh calibration](../../benchmarks/results/tools/stock-sweep-darwin-arm64.jsonl.gz).
The 200 ms stock arm again had the highest median throughput.

In the [first 30 holdout blocks](../../benchmarks/results/tools/balanced-darwin-arm64.jsonl.gz)
all 240 commands completed, including 960 crate artifacts and 720 browser
checks. Both the optimized and tuned servers overlapped commands in 30/30
trials. Strict stock overlapped in 0/30. The original 100 ms profile with
an extra nice increment of 8 improved throughput over strict stock by
56.55% [+35.82%, +70.28%]. It **missed the throughput guardrail** against
tuned stock at −6.95% [−19.43%, +1.60%]. Full-window foreground P95
changed −0.25% [−17.20%, +11.58%]. The median maximum launch wait was 2 ms
versus 20.5 ms for tuned stock. The early launch alone could not determine
the total duration of the browser run.

#### Checking the longer jobs with matched settings

[100 independent five-arm blocks](../../benchmarks/results/tools/paired-period-darwin-arm64.jsonl.gz)
kept the real commands and concurrency settings unchanged. All 1,000
commands succeeded. Validation counted 4,000 fresh compiler artifacts
and 3,000 browser checks. All supervised pairs overlapped. This comparison
used 200 ms for the candidate, no extra priority adjustment, and the
same 200 ms for tuned stock. The original 100 ms / +8 profile and the
100 ms default also ran within each block.

| Profile | Median commands/min | Median batch (ms) | Paired throughput vs tuned stock | Full P95 change vs tuned stock |
| --- | ---: | ---: | ---: | ---: |
| Direct | 9.47 | 12,676.52 | — | — |
| Tuned stock, 200 ms | 9.35 | 12,836.24 | Reference | Reference |
| Optimized, 100 ms / +8 | 9.44 | 12,706.42 | −0.77% [−2.73%, +2.27%] | +2.30% [−1.36%, +5.47%] |
| Optimized, default 100 ms / +0 | 9.32 | 12,879.45 | +0.17% [−1.37%, +2.29%] | +0.46% [−1.19%, +3.11%] |
| Optimized, 200 ms / +0 | 9.41 | 12,752.38 | +0.99% [−0.44%, +2.79%] | −1.25% [−1.89%, +1.51%] |

Both confidence intervals for the matched configuration fit the 5%
guardrails. **There is no demonstrated heavy-tool speedup.** The original
profile also performed differently in the new blocks, and the two
optimized configurations did not separate on throughput. This prevents
attributing the entire change to nice or sampling. The strong result on
short native commands cannot be extrapolated to a browser-dominated batch.

### Repeated arrivals, a light command and contention

The [first sustained test](../../benchmarks/results/balanced-stream-darwin-arm64.jsonl.gz)
delivered four pairs 200 ms apart, with 60 blocks and 2,400 completed
commands. The optimized pool completed a median 361.42 commands/min
against 354.16 with tuned stock, 208.11 with strict stock and 463.95
without a live-task limit.

- **The original sustained screen failed.** The paired throughput change
  against the fastest calibrated stock interval, 500 ms, was effectively
  zero [−3.85%, +4.88%]. Full P95 changed +8.40% [−0.13%, +22.52%]
  and payload P95 +13.81% [−2.35%, +29.54%], both over the 5% point
  limit. Matching the stock interval to 100 ms gave +2.73% throughput
  [+0.44%, +7.03%] with full and payload P95 changes of −1.91% and
  −8.05%. Differences in sampling and external load matter.
- Against direct execution, the two-slot pool gave up 22.06% throughput
  [−25.33%, −19.88%] but cut full-window P95 by 29.39%
  [−35.82%, −24.15%]. The single-burst result does not carry over to an
  unconstrained queue of eight commands.

#### Matching the sustained sampling interval

A [fresh 300-block comparison](../../benchmarks/results/matched-period-stream-darwin-arm64.jsonl.gz)
kept the same binaries, limits, priority and 200 ms arrivals. All **9,600
commands** finished. It included the original 100 ms pool, the same pool
at the stock control's 500 ms interval, 500 ms tuned stock, and direct.
The longer interval was fixed before collecting these blocks.

| Profile | Commands/min | Elapsed (ms) | Full P95 (ms) | Payload P95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Direct | 483.34 | 993.09 | 3.858 | 3.990 |
| Tuned stock, 500 ms | 373.28 | 1,285.89 | 3.043 | 3.294 |
| Optimized, 100 ms | 386.17 | 1,242.99 | 3.169 | 3.461 |
| Optimized, 500 ms | 391.76 | 1,225.26 | 3.050 | 3.298 |

- At the same 500 ms interval, throughput improved **5.22%** [+3.62%,
  +6.77%] over tuned stock. Full P95 changed −0.38% [−3.59%, +3.91%].
  Payload P95 changed −0.87% [−4.42%, +3.01%]. Both confidence bounds
  cleared the 5% guardrail in this experiment.
- Against the 100 ms optimized arm in these same blocks, the 500 ms arm
  gained 2.12% throughput [+0.55%, +3.42%]. The original 100 ms profile
  itself now gained 2.81% over tuned stock with both probe point estimates
  below +1%. The difference from the first 60 blocks cannot be attributed
  entirely to sampling.
- Against direct, the matched 500 ms pool lost 18.29% throughput but
  reduced full P95 by 18.77%. A slower sample can also delay detecting
  a change in demand or pressure. This is a workload-specific option,
  and the shipped default remains 100 ms.

#### Light commands and exclusive access

In the [30-block wait and lock controls](../../benchmarks/results/balanced-limits-darwin-arm64.jsonl.gz),
a command waiting 1.1 seconds had +0.87% elapsed overhead [+0.32%, +1.63%]
against direct. For conflicting writers, each managed arm finished 120/120,
while uncoordinated direct execution returned 60 conflicts in 120 attempts.
No incomplete arm qualified for timing. The optimized lock path cost
3.59% throughput [−5.85%, −0.30%] against tuned native label limits.
It retains the helper for the additional inherited advisory lock.

[Pi and Qwen Code shell runners](../../benchmarks/results/balanced-agents-darwin-arm64.json)
also swapped lock ownership in separate private pools. Each completed
an interactive attachment. A waiter cancelled in the queue returned 130,
the holder finished normally and neither run left outstanding work.
These checks used the local shell execution components with fixed test
input. They made no provider calls.

## What changed in the experiment

The original comparison measured a **44.28% paired loss** against direct
execution for two simultaneous commands. Their supervised workloads never
overlapped in the 30 original project-grouped trials. All 30 direct pairs
overlapped. Strict stock Ripsaw showed the same serialization. The issue was
the interaction of a saturated host with the idle gate, in addition to
the cost of launching a helper.

The first 100 events in the original probe covered scheduled offsets
0–198 ms. In 16 of 30 original project-grouped trials none occurred
inside a payload. The follow-up retains that opening statistic and adds
two windows. **Full** includes each scheduled event from readiness to
the last client exit. **Payload** uses the union of measured workload
intervals, including intentional waits. Neither is an editor benchmark.
The older and newer percentages must not be subtracted as a paired result.

### Protocol

- Host throughput and foreground delay are observed together. A separate
  process round-trips 32 KiB on a fixed schedule and charges backlog to
  the original arrival. Take each trial's nearest-rank P95, then the
  median of paired changes. Small-session latency uses one observation
  per block and compares P95s across blocks. Intervals resample 2,000
  sets of whole paired blocks. Results are unadjusted across secondary
  endpoints.
- Fresh private servers, two estimated CPU units and two live slots.
  Disk observation and session accounting are common to managed trials.
  Linux cgroups are off in this experiment. Server and probe setup are
  untimed. Caller process creation, queueing, command startup and final
  client exit are timed. The machine was busy with unrelated work.
  Cache state, external load and thermal conditions were uncontrolled.
- Every strategy runs the same scheduled source work in shuffled order
  within a block. A failure disqualifies an entire arm for that case.
  Throughput counts completed original commands per minute. Neither
  child processes nor probe observations count as independent successes.
- The strict stock control keeps host idle on at 50 ms. The configured
  stock control maps roots to projects and disables host-idle feedback.
  A separate 20-block sweep of 50, 100, 200 and 500 ms chose 200 ms for
  the initial mixed burst and 500 ms for the longer stream by median
  useful throughput. The two controls use the same unmodified v0.5.7
  binary. The optimized pool keeps host feedback and conditionally
  admits a second job. See [policy and limits](../architecture/design.md).
- The launcher and probe ran at nice +8. The fixed RC2 profile used 200 ms
  sampling and no additional increment. The initial RC1 profile used 100 ms
  and an extra +8 on background children. The shipped server defaults to
  100 ms and no increment. See each trace header for overrides.
  Only the final interactive request was marked. Priority adjustment is
  best effort. The profile combines policy, transport and launch changes.
  An experimental Darwin background scheduling class timed out during
  development and was discarded.
- The primary screen allows 5% loss in throughput and 5% increases in
  both full and payload P95 (0.05 ms on a sub-millisecond baseline).
  Use the adverse confidence bound to claim a limit with 95% confidence.
  A point estimate alone passing a screen gives weaker evidence. Small
  root waiting targets a 25% reduction with at most 10% extra time for
  the heavy root and 5% for the batch. The marked interactive response
  target is a 20% reduction. No timing threshold blocks pull requests.

### Reproduction

`make setup` installs local builds. `make perf BLOCKS=3` checks a short
contemporary comparison. Use the [synthetic driver](../../benchmarks/compare.md)
or [real commands](../../benchmarks/tools/README.md) for longer campaigns with
the settings in each trace header. `make evidence` validates compressed
raw-file digests, recomputes the reports and checks their canonical
digests against the committed index. This checks the evidence in the
repository. It does not rerun timings on the reader's machine.
