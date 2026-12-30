# P48 callback queue comparison

The [native run](https://github.com/xxwtiancai/AgentKernel/actions/runs/52860558834) passed all six processes on [1d7508f](https://github.com/xxwtiancai/AgentKernel/tree/1d7508faf07b94690811f6bd40d32c12f3982898/tests/cost/b6/p48). A1 reuses A0 for this scope. The [paired job](../../../../.github/workflows/p48-compare.yml) compares the unchanged [Agentbox scheduler](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/scheduler/scheduler.ts) against the installed Node SDK. The shared scope is [P48.S and P48.E03](../p48/README.md). Each tenant can run one callback. The waiting cap is global.

## Decision and observations

Both subjects must pass the frozen judge in all six pairs. The job checks the original source and license, [frozen input and observer hashes](frozen.sha256), then runs the negative controls. It builds a private SDK archive and installs it offline into a separate consumer. It checks the files used by the public scheduler entry against the checkout.

Each subject runs in a fresh unprivileged process on one runner. The order alternates AB, BA, AB, BA, AB, BA. Each process runs the seven cases twice with fresh queues. The cold pass comes first. The warm pass reuses the running Node process. The job retains failed runs and withholds aggregate timings if any observation fails.

| Evidence | Interpretation |
| --- | --- |
| `order.txt`, `N-A.jsonl`, `N-B.jsonl` | Actual order and exit codes, callback starts and ends, handoffs to callers, refusals and timeouts |
| `measures.json`, `verdict.json` | Per-case waits, receipt latencies, callback counts and queue peaks, plus the range and median for six whole-process and case-total observations per arm |
| `N-A.time`, `N-B.time`, `install.time` | Wall seconds, process peak RSS in KiB, and the separate candidate installation cost |
| `environment.txt`, `controls.tap`, `SHA256SUMS` | Versions, resource limits, observer controls and checksums |

The forced 150 ms queue timeout runs twice per process. A includes Node's type transformation for the original TypeScript source. B loads the installed JavaScript entry. Both process timings include startup and event recording. They do not isolate scheduler speed. No performance winner or production throughput claim follows.

## Maintenance accounting

The [registered rule](../../../../docs/architecture/coordination/evidence/comparisons.md) gives the existing native implementation zero added production lines. `upstream.patch` must be empty. The candidate count includes the entire [consumer binding](candidate.mjs) and [installation manifest](consumer.json), including imports, braces and refusal mapping. The existing native comparison binding is visible separately. The relative reduction is undefined and cannot meet a 25% target.

`cost.tsv` shows physical lines, nonblank code lines and bytes. It separates shared runtime, binding, production configuration, generated files, staging and verification. Both sides use the original source layout. `sdk.patch` records the shared scheduler changes since the baseline. The archive inventory and package lock show the full installation footprint. This experiment covers neither durable queues nor an L2 host migration.
