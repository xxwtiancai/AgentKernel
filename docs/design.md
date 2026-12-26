# What owns a launch decision?

AgentKernel runs one foreground command at a time per invocation. An arbitrary
number of cooperating invocations can share a local Ripsaw pool. The central
design choice is that **only the pool can admit a live command**. A snapshot
taken by one CLI is already stale when a second CLI arrives.

## Live path

```text
caller A  ── ak run ─┐
                     ├─ attached Ripsaw clients ─┬─ one same-user pool
caller B  ── ak run ─┘                            │   project fairness
                                                  │   CPU, memory, disk, job caps
                       stdin / stdout / stderr ────┘
                                                         │ grant
                                                         ▼
                                              ak _exec → original argv
```

1. The caller separates options at the first literal `--`. A direct call
   or an inherited grant uses the caller's execution context. Nested resource
   requests fail before they can wait on their own parent.
2. The [adapter](adapters.md) builds at most one live command vector. Version
   and concurrency settings come from the operator. It never probes a
   possibly side-effecting wrapper with an extra invocation.
3. The client checks the endpoint, the installed Go build metadata and the
   server build. Passive reads and cancellation use two small operations
   from the [pinned v0.5.7 wire protocol](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/cmd/ripsaw/wire.go).
   A live status read never starts a process. A lookup after completion
   can invoke the backend's read-only history command. Actual submissions use the
   unmodified `ripsaw run` executable, including its stdio handling,
   supervision and optional jobserver.
4. A new random 128-bit request ID travels in the run name. The job label is
   stable across calls. By default a backend project represents a project,
   with the session retained for attribution. With explicit session grouping,
   a backend project represents the pair (project, root). Every child under
   that pair shares its account. This can give a many-session project more
   weight against other projects. A global named lock instead uses a single
   shared backend label and a live limit of one.
5. The launcher becomes the attached client via exec. The server starts the
   helper after admission. It strips the command envelope, checks severe
   pressure on macOS, optionally acquires a nonblocking crash guard, then
   becomes the target with its original arguments. No shell is inserted.
   This keeps the target arguments out of the stock journal and preserves
   the PID used for supervision.
6. The caller receives the original exit code or a backend error. Status
   correlates only recognized AgentKernel labels and names. A terminal
   receipt comes from [Ripsaw history](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/cmd/ripsaw/history.go).
   A dropped or rotated receipt leaves the outcome unknown.

## Safety and limits

| Invariant | Implementation | Observable limit |
| --- | --- | --- |
| One launch per request | One attached task, no detach, retry or shell interpolation | Loss of the server can leave a running target. The client never decides to repeat it. |
| No stale cancellation | Open a connection first, match its kernel peer PID against a fresh status, require a unique request, and send ID plus label over that same connection. Check the exact terminal receipt. | An unknown state is an error. Cooperative participants can forge metadata. |
| No split admission | Ripsaw owns the queue, measurement and debit. The CLI only submits fixed options. | Current host idle cannot predict concurrent submissions. |
| Named exclusivity | Stable cross-project job with `--max-job 1`. A nonblocking advisory lock protects a surviving writer across a pool restart. | The extra guard requires a local filesystem with working flock and a foreground program that keeps inherited descriptors. |
| Estimates stay estimates | `--memory` becomes a pinned need, `--disk` targets the working filesystem. No generated memory maximum. | The stock pool can admit a first job without a free-memory check. A macOS watchdog may still kill a runaway task. |
| No hidden history service | Only the existing pool can retain performance samples. | A fresh pool directory starts empty. Stock learning can occur during a trial. Offline replay never reads that history. |

The [operations guide](operations.md) covers permission boundaries, exit
codes, recovery and rollback. No SSH, remote work stealing, GPU scheduling,
daemon supervision, project dependency inference or business-level diagnosis
is part of this implementation.

## Why these rules

| Evidence | Decision | Boundary |
| --- | --- | --- |
| [Ripsaw scheduling code](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/internal/pool/pool.go#L645-L779) and [learned startup charge](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/internal/pool/learned.go) | Reuse its project accounting and immediate startup debit. Compare session mapping before considering a fork. | A cold charge is independent of a Playwright worker count. |
| [ToolSched, §3.3](https://arxiv.org/html/2611.05269v1) | In replay, account for new claims invisible to the sampling window and separate CPU service from memory peaks. | The paper uses different sampling and prediction policies. Its performance figures do not measure this binary. |
| [AgentCgroup](https://arxiv.org/abs/2602.09345) | Preserve the command and process family as the measurement boundary. Test cancellation of children. | Linux kernel isolation and agent workloads differ from a local macOS session. |
| [Google, Large-scale cluster management with Borg](https://research.google/pubs/large-scale-cluster-management-at-google-with-borg/) | Expose admission decisions, runtime measurements and enforcement as distinct capabilities. Keep simulation independent of execution. | A cooperative local pool cannot promise the process isolation or failure recovery of a managed cluster. |
| [Google, The Tail at Scale](https://research.google/pubs/the-tail-at-scale/) | Measure a foreground tail percentile alongside completed background work, including startup and queue delay. | A local probe is a proxy. A low probe P95 alone cannot establish editor responsiveness. |
| [UC Berkeley, Dominant Resource Fairness](https://www.usenix.org/conference/nsdi11/dominant-resource-fairness-fair-allocation-multiple-resource-types) | Distinguish CPU accounting, capacity constraints and allocation fairness. | The replay score counts CPU service. No DRF guarantee applies to unknown, non-preemptive local commands. |
| [qex bounded bypass](https://github.com/stephenc/qex/blob/dc0ad26a84875c8e9d4b9bcb7bc195a707b45301/src/sched.rs#L1499-L1545) and [Slurm backfill](https://slurm.schedmd.com/sched_config.html) | Replay can bound how often a later request takes a constrained resource. | Without trustworthy job durations there is no guaranteed start time. |

## Promotion rule

The [simulator](replay.md) has its own entry point and no execution path.
Changing its policy cannot change a live run. A live extension would require a
counterexample on a configured stock pool, a small versioned change in the
same admission loop, independent ablations for each feature and a rollback.
A speed comparison must include all failures, front-end latency, useful
throughput and the strongest feasible static or upstream control. See the
[measurement protocol](../bench/README.md).
