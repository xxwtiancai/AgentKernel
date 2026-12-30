# Default scheduling on real Go projects

[简体中文](auto-performance.zh-CN.md) · [Setup](../guides/agents.md#manage-the-queue) · [GitHub Actions](https://github.com/xxwtiancai/AgentKernel/actions/runs/52434705436) · [Method](../../benchmarks/README.md#installed-automatic-scheduling)

**Eight jobs arrive together. A second session asks for a short test 80 ms later.** We measured both completion times, foreground delay and resource peaks.

**The most consistent gain was a quicker response for the second session.** In mixed batches the short test finished 77.90% sooner on Linux and 84.48% sooner on macOS than with the previous client. Linux batch time improved by 5.11%. The macOS interval included zero. Both systems took longer to drain than direct execution while reducing foreground delay and sampled memory. Against the two-slot previous version, Linux spent 27.20% more peak RSS on the mixed batch. Median host CPU peaks still reached 100% on both systems. All 162 mixed Linux grants had a three-slot ceiling, with 92 two-worker and 70 one-worker settings. The macOS clients saw high load on all 162 grants and used two slots with two workers per command.

## Experiment

Each platform used three independent hosted runners. Linux x86-64 had four logical CPUs and macOS arm64 had three. Every runner tried all six orderings of the three arms, yielding 18 paired blocks per case per platform and **2,916 timed commands** in this second comparison. Every built executable had to run and match the intended package. Each test had to pass the expected number of times.

| Arm | Configuration |
| --- | --- |
| Direct | Unwrapped Go in an isolated home without AgentKernel |
| Previous | Clean install of [bf89204](https://github.com/xxwtiancai/AgentKernel/commit/bf8920464e9c8c59e456f054c3cd262ec996d3aa) with two fixed slots |
| Adaptive | Clean install of [aea6042](https://github.com/xxwtiancai/AgentKernel/commit/aea60422e62134d83643fe9faecd1442c04821fa) with default session turns, pressure checks and worker controls |

All arms ran the same real commands with simulated agent identities. The two installed clients used their actual shims. Model and editor latency were outside the test. Upgrades keep their configured ceiling, so a two-slot upgrade may differ from a fresh Linux install.

- Warm builds link four AgentKernel and four Ripsaw executables using primed dependencies.
- Concurrent tests run eight Go test commands with five uncached passes each.
- Mixed batches interleave four incremental builds with four test commands. Unique Go source overlays invalidate each command package while retaining the warm dependency cache.
- In every case the second session runs `TestDo` in Go's `x/sync` after the first eight processes start. Its response includes dispatch delay from the original deadline, admission and execution.

**Reading the tables** · The first three values are arm medians. Each change is a median of within-block percentages. Negative means lower. Brackets give a 95% interval from 2,000 resamples stratified by runner. An interval spanning zero leaves the direction unresolved. These estimates are specific to the measured runners with no adjustment for multiple comparisons.

Foreground P95 measures a separate compression round trip every 2 ms, including deadline misses. Peak CPU is whole-host utilization over rolling windows of at least 200 ms, including other services. CPU changes are relative percentages. Peak RSS sums sampled workload process groups, targeting 50 ms intervals. Samples can miss short peaks and count shared pages more than once.

## Linux

### Warm builds

| Metric | Direct | Previous | Adaptive | vs direct | vs previous |
| --- | ---: | ---: | ---: | ---: | ---: |
| Elapsed · ms | 1007.408 | 1234.816 | 1012.354 | 1.16% [-1.60, 2.36] | -18.49% [-19.52, -17.39] |
| Foreground P95 · ms | 5.021 | 1.911 | 1.744 | -64.53% [-67.05, -62.73] | -5.95% [-14.83, 5.44] |
| Host CPU peak · % | 100.000 | 82.165 | 94.387 | -5.61% [-6.25, -5.03] | 14.90% [14.06, 15.30] |
| Peak RSS · MiB | 1030.385 | 323.518 | 445.014 | -56.62% [-58.15, -56.11] | 38.13% [36.78, 39.33] |
| Short test · ms | 583.591 | 1154.816 | 481.879 | -19.42% [-23.68, -12.96] | -58.59% [-59.54, -58.17] |

Median short-session queue wait went from 1024 to 261 ms. The short test finished before the initial batch drained in 0/18 previous and 18/18 adaptive trials. Maximum sample gaps in column order were 62.622, 55.412, 73.458 ms.

### Concurrent tests

| Metric | Direct | Previous | Adaptive | vs direct | vs previous |
| --- | ---: | ---: | ---: | ---: | ---: |
| Elapsed · ms | 869.543 | 1024.079 | 807.126 | -6.91% [-7.68, -6.16] | -21.27% [-22.11, -20.26] |
| Foreground P95 · ms | 5.037 | 1.415 | 1.240 | -76.30% [-80.45, -73.40] | -15.30% [-26.82, -3.25] |
| Host CPU peak · % | 100.000 | 75.468 | 88.046 | -11.95% [-13.29, -10.26] | 17.82% [15.50, 18.82] |
| Peak RSS · MiB | 871.890 | 271.863 | 358.127 | -59.02% [-61.08, -57.32] | 32.03% [26.90, 34.94] |
| Short test · ms | 583.126 | 944.079 | 375.255 | -33.61% [-37.45, -27.76] | -60.43% [-61.13, -58.91] |

Median short-session queue wait went from 817 to 178 ms. The short test finished before the initial batch drained in 0/18 previous and 18/18 adaptive trials. Maximum sample gaps in column order were 61.913, 52.688, 54.008 ms.

### Incremental builds and tests

| Metric | Direct | Previous | Adaptive | vs direct | vs previous |
| --- | ---: | ---: | ---: | ---: | ---: |
| Elapsed · ms | 1995.653 | 2182.463 | 2059.698 | 5.23% [0.20, 6.93] | -5.11% [-7.01, -1.66] |
| Foreground P95 · ms | 3.966 | 2.239 | 1.669 | -57.24% [-60.43, -52.98] | -26.13% [-29.97, -23.68] |
| Host CPU peak · % | 100.000 | 100.000 | 100.000 | 0.00% [0.00, 0.00] | 0.00% [0.00, 0.00] |
| Peak RSS · MiB | 880.244 | 336.070 | 418.601 | -52.01% [-54.58, -50.02] | 27.20% [16.87, 34.84] |
| Short test · ms | 615.775 | 2052.341 | 446.860 | -32.84% [-36.32, -17.34] | -77.90% [-79.93, -77.05] |

Median short-session queue wait went from 1921.5 to 216.5 ms. The short test finished before the initial batch drained in 6/18 previous and 18/18 adaptive trials. Maximum sample gaps in column order were 60.6, 55.308, 53.989 ms.

## macOS

### Warm builds

| Metric | Direct | Previous | Adaptive | vs direct | vs previous |
| --- | ---: | ---: | ---: | ---: | ---: |
| Elapsed · ms | 3263.260 | 3847.443 | 4284.075 | 19.88% [17.57, 32.69] | 4.59% [-3.06, 13.84] |
| Foreground P95 · ms | 126.370 | 7.786 | 8.241 | -92.74% [-94.89, -89.18] | 5.15% [-6.75, 38.48] |
| Host CPU peak · % | 100.000 | 100.000 | 100.000 | 0.00% [0.00, 0.00] | 0.00% [0.00, 0.00] |
| Peak RSS · MiB | 1215.039 | 420.570 | 426.235 | -65.28% [-68.17, -62.72] | -1.03% [-8.52, 5.29] |
| Short test · ms | 1306.633 | 3259.753 | 830.618 | -35.10% [-43.89, -18.52] | -75.70% [-77.84, -70.30] |

Median short-session queue wait went from 2918 to 406 ms. The short test finished before the initial batch drained in 9/18 previous and 18/18 adaptive trials. Maximum sample gaps in column order were 687.336, 208.181, 197.294 ms.

### Concurrent tests

| Metric | Direct | Previous | Adaptive | vs direct | vs previous |
| --- | ---: | ---: | ---: | ---: | ---: |
| Elapsed · ms | 1688.570 | 1839.224 | 1898.730 | 12.46% [-1.17, 27.55] | 4.86% [-3.92, 12.67] |
| Foreground P95 · ms | 98.610 | 19.223 | 10.655 | -91.60% [-93.49, -86.16] | -50.97% [-63.58, -5.18] |
| Host CPU peak · % | 100.000 | 100.000 | 100.000 | 0.00% [0.00, 0.00] | 0.00% [0.00, 0.00] |
| Peak RSS · MiB | 1012.351 | 285.640 | 283.429 | -71.88% [-72.97, -70.85] | 1.86% [-5.82, 5.10] |
| Short test · ms | 1131.719 | 1726.461 | 757.687 | -40.80% [-46.16, -36.87] | -58.16% [-62.49, -54.47] |

Median short-session queue wait went from 1382.5 to 373.5 ms. The short test finished before the initial batch drained in 1/18 previous and 18/18 adaptive trials. Maximum sample gaps in column order were 432.133, 289.059, 195.309 ms.

### Incremental builds and tests

| Metric | Direct | Previous | Adaptive | vs direct | vs previous |
| --- | ---: | ---: | ---: | ---: | ---: |
| Elapsed · ms | 4590.576 | 4980.989 | 4613.181 | 10.84% [3.49, 15.61] | -6.93% [-10.60, 9.96] |
| Foreground P95 · ms | 186.601 | 7.686 | 6.955 | -93.59% [-97.45, -88.68] | -11.34% [-17.58, -5.34] |
| Host CPU peak · % | 100.000 | 100.000 | 100.000 | 0.00% [0.00, 0.00] | 0.00% [0.00, 0.00] |
| Peak RSS · MiB | 986.578 | 419.985 | 398.000 | -60.98% [-62.25, -59.54] | -6.40% [-11.73, -2.03] |
| Short test · ms | 1455.844 | 4540.224 | 639.949 | -51.73% [-57.98, -48.68] | -84.48% [-85.96, -82.60] |

Median short-session queue wait went from 4204.5 to 288 ms. The short test finished before the initial batch drained in 14/18 previous and 18/18 adaptive trials. Maximum sample gaps in column order were 382.864, 363.1, 198.552 ms.

## Boundaries

- A session gets opportunities to start work. A single delayed request cannot prove equal CPU shares over time, and a running job retains its slot. The [cross-session regression](../../tests/integration/test_auto.py) separately checks four rounds with both sessions backlogged.
- The [handoff study](https://github.com/xxwtiancai/AgentKernel/actions/runs/52434705424) recorded zero late overtakes in 60 trials at each slot count on each OS. On Linux, twelve tiny Git checks with two slots took 31.530 ms versus 27.197 ms previously. Host sampling and queue management have measurable costs for millisecond-scale work.
- Each result includes every default change, including concurrency, turn order and tool settings. The study cannot isolate one mechanism. Ripsaw was a build target. This experiment did not compare against its tuned scheduler or repeat the older compression study that lost 44.3% throughput.
- No personal machine was used and we did not deliberately exhaust runner memory. [Controlled inputs](../../packages/cli/internal/autorun/admit_test.go) exercise budget withdrawal and recovery separately.

## Evidence

- [First comparison](https://github.com/xxwtiancai/AgentKernel/actions/runs/52433881453) · Seeds 817019–817021 · [Linux](../../benchmarks/results/auto/first-linux.csv) · [macOS](../../benchmarks/results/auto/first-macos.csv). Linux mixed batches took 9.57% longer than the previous client with an interval of 3.97% to 13.58%. This led to testing a larger compiler share when the division left spare CPU capacity.
- [Second comparison used above](https://github.com/xxwtiancai/AgentKernel/actions/runs/52434705436) · Seeds 912701–912703 · [Linux CSV](../../benchmarks/results/auto/linux.csv) · [macOS CSV](../../benchmarks/results/auto/macos.csv). CI recomputes all arm medians and paired intervals from these observations. The two independent rounds are not paired with one another.
- Both comparisons used Go 1.27.5. [Replay instructions](../../benchmarks/README.md#installed-automatic-scheduling) explain the raw records. GitHub Actions retains the full task checks, foreground samples and resource readings for 30 days. The CSV files retain per-trial metrics only.
