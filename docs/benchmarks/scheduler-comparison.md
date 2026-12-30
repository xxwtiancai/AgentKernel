# How long does a late test wait?

[简体中文](scheduler-comparison.zh-CN.md) · [Setup](../guides/agents.md#private-queue) · [GitHub Actions](https://github.com/xxwtiancai/AgentKernel/actions/runs/52439586258) · [Protocol](../../benchmarks/README.md#comparing-local-schedulers) · [Code](../../benchmarks/local_schedulers.py)

The tested [AgentKernel revision](https://github.com/xxwtiancai/AgentKernel/commit/501f7f3cdd62326612cb78e08999ee0350edca94) uses a fresh private queue. The normal and background columns both use `ak exec`. Background additionally requests a child nice value of at least 8. [Hostslot v0.11.1](https://github.com/ryusenkei-inc/hostslot/tree/91c979692809865b356482dd8b160a56bb85ae55) uses its default limits and background priority. [Stock Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6) uses a fixed two-CPU, two-live-job budget and 200 ms sampling. Each route uses the same approved Go commands. Resource ceilings differ.

Each block starts eight incremental builds and test commands in one session. A second session requests one short test at +80 ms. Each platform ran ten paired blocks on one GitHub-hosted machine with all five routes per block, **900 timed commands across both platforms**. Order and immediate predecessors were balanced using seed 184953. Every command had to produce its expected executable or test pass count. Both external services were started before timing with fresh state. This tests explicit command scheduling with simulated agent markers, excluding IDE integration and hook activation.

The first five numeric columns are medians. The last three columns give the median percentage change within matched blocks and a 95% percentile interval from 2,000 paired bootstrap draws. Lower values mean shorter times or smaller peaks. A range spanning zero is inconclusive. Intervals do not account for different machines or multiple comparisons.

**The second session got its result sooner with the default local queue.** Against Hostslot, short-test latency fell 77.64% on Linux and 89.89% on macOS. The trade-off was 16.51% and 45.92% more sampled peak RSS respectively. Relative to Ripsaw, Linux batch time fell 18.85%. The macOS batch interval crossed zero, as did the short-test intervals on both systems.

**Priority remains optional.** Compared with Hostslot, default Linux foreground P95 was 72.63% higher. The background option reduced P95 by 42.94% compared with default AgentKernel on Linux. Its macOS effect was inconclusive.

## Linux · x86_64 · 4 CPU

[CSV](../../benchmarks/results/schedulers/linux.csv) · [GitHub Actions](https://github.com/xxwtiancai/AgentKernel/actions/runs/52439586258/job/162219032450)

| Metric | Direct | Hostslot | Ripsaw | AK | AK background | AK vs Hostslot | AK vs Ripsaw | Background vs AK |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Elapsed · ms | 2619.204 | 2894.390 | 3317.890 | 2688.677 | 2644.898 | -7.02% [-10.34, -1.90] | -18.85% [-23.08, -14.53] | -1.83% [-5.61, -0.28] |
| Foreground P95 · ms | 6.332 | 1.196 | 1.630 | 1.876 | 1.069 | 72.63% [37.07, 102.14] | 23.63% [-2.44, 47.47] | -42.94% [-47.70, -35.96] |
| Host CPU peak · % | 100.000 | 100.000 | 100.000 | 100.000 | 100.000 | 0.00% [0.00, 0.00] | 0.00% [0.00, 0.00] | 0.00% [0.00, 0.00] |
| Peak RSS · MiB | 873.635 | 340.586 | 305.861 | 410.912 | 424.416 | 16.51% [2.33, 25.26] | 31.34% [18.29, 46.16] | 4.13% [-5.99, 6.04] |
| Short test · ms | 752.447 | 2779.452 | 1318.880 | 589.546 | 578.186 | -77.64% [-79.95, -75.80] | -53.62% [-59.38, 29.13] | 2.21% [-10.03, 9.57] |

## macOS · arm64 · 3 CPU

[CSV](../../benchmarks/results/schedulers/macos.csv) · [GitHub Actions](https://github.com/xxwtiancai/AgentKernel/actions/runs/52439586258/job/162219032773)

| Metric | Direct | Hostslot | Ripsaw | AK | AK background | AK vs Hostslot | AK vs Ripsaw | Background vs AK |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Elapsed · ms | 4286.412 | 7052.970 | 5715.635 | 4722.800 | 4624.662 | -32.01% [-35.92, -21.22] | -11.83% [-24.14, 2.80] | 1.08% [-11.08, 4.77] |
| Foreground P95 · ms | 78.400 | 6.843 | 7.722 | 6.680 | 7.534 | 1.97% [-5.29, 11.86] | -4.92% [-19.53, 3.27] | 2.49% [-9.39, 34.98] |
| Host CPU peak · % | 100.000 | 100.000 | 100.000 | 100.000 | 100.000 | 0.00% [0.00, 0.00] | 0.00% [0.00, 0.00] | 0.00% [0.00, 0.00] |
| Peak RSS · MiB | 904.414 | 265.070 | 320.696 | 396.718 | 383.329 | 45.92% [33.01, 69.68] | 18.13% [-1.43, 31.46] | -0.01% [-6.84, 11.67] |
| Short test · ms | 1316.965 | 6972.970 | 685.417 | 675.003 | 737.438 | -89.89% [-91.79, -88.55] | -2.42% [-16.14, 6.87] | 5.76% [-14.54, 27.15] |

## What the numbers cover

- The batch clock includes all nine processes. Short-test time includes dispatch and queueing from the original +80 ms deadline. It measures one late arrival, with no claim of equal CPU shares.
- Foreground P95 measures a separate 2 ms compression probe. Host CPU is peak whole-system utilization over windows of at least 200 ms. It reached 100% on both machines. The experiment does not demonstrate a lower CPU peak.
- Memory samples sum RSS for the launcher and daemon process trees approximately every 50 ms. Shared pages can count more than once. Brief or reparented processes can escape sampling.
- Direct execution had the lowest median batch time on both machines. The paired intervals comparing AK batch time with direct execution crossed zero. The two external services start each trial without a learned workload history. Their configured concurrency, priorities and memory budgets differ from AgentKernel's. This result cannot isolate the scheduling algorithm or establish a universal ranking.
- The [earlier automatic-mode study](auto-performance.md) used different clients and machines. Compare only within a study. The CSV files retain each block. CI recomputes the tables. Full samples and sanitized completion checks are in the linked Actions artifacts for 30 days.
