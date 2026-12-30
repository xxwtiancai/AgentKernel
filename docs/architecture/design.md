# What owns a launch decision?

## Coordinating multi-turn work

The [coordination SDK](../api/README.md#coordinate-agents) distinguishes a
task, an execution attempt, and the temporary grant for a single turn.
When a worker yields to a child, its grant is released. A resumed attempt
has a new grant. The host decides when it is safe to mark a remote turn
released. A message receipt by itself cannot make that decision. See the
[host example](../../examples/sqlite/README.md) and [RFC](coordination/README.md).

## In-process tool calls

The [Python](../../bindings/python/agentkernel_scheduler/__init__.py) and
[JavaScript](../../packages/scheduler/scheduler.js) implementations keep a FIFO
queue per session in insertion order. After granting a request, a session
with remaining work moves to the back. When the last served session is
again first and another session is waiting, the other session gets a turn.
A request is admitted only if its full weight fits, so a heavy head request
can temporarily leave room unused. A callback releases its grant in a
finally block. Queue mutations are synchronous on one event loop.

This instance never talks to a shared server or the local file-lock
protocol. It sees only calls submitted to that instance and tracks call
lifetimes rather than CPU use. See [SDK ownership](../api/README.md#scheduling-contract).

## Cross-process commands

AgentKernel runs one foreground command at a time per invocation. An arbitrary
number of cooperating invocations can share a local Ripsaw pool. For commands
submitted to that pool, **only its event loop can grant admission**. The
automatic local path has a separate, process-local execution boundary.

## Automatic local admission

The [launcher](../../packages/cli/internal/cli/local.go) has two distinct lifetimes.
`ak agent` sets a scoped PATH and session key and replaces the launcher
process without taking a slot. A supported child found through that PATH
uses the normal shim. `ak exec` submits one complete argument vector,
including tools outside the shim list, to the same local queue. It
preserves nested tool calls without taking another slot. Neither requires
a socket or a change to the caller's approval policy.

A private installation records the `none` mode and a separate identifying
file. If the manifest disappears, recovery can still distinguish this
mode from an old Zsh installation. Stale agent paths with only built-in
Codex or Claude markers cannot activate a new private installation.

The [local wrapper](../../packages/cli/internal/autorun/slots.go) holds the shared installation
lease while waiting and running. This keeps the files used for locking stable
and prevents reconfiguration or uninstall from splitting a live queue.

Every contender takes the independent exclusive lock on the read-only
`enabled.json` before trying a slot. When there is one slot the current
waiter blocks in the kernel. With several slots, it retains the validated
file descriptors and checks all slots after 1, 2 and then 4 ms between scans.
On macOS a [vnode unlock event](https://developer.apple.com/documentation/dispatch/dispatchsource/filesystemevent/funlock)
can wake it sooner. After registering it scans again to catch a release
during setup. Events only trigger a fresh lock attempt. Missing events
or a denied subscription leave the bounded timer in effect.

**Session turns.** The [registration code](../../packages/cli/internal/autorun/turn.go)
uses a second, short lock on `session-gate`. A wrapper holds one shared
POSIX byte-range lock on the empty `sessions` file. Its offset encodes a
32-bit fingerprint of the agent family and session ID, a virtual round
and a running bit. Shell commands and session IDs never go into the file.
A missing Claude ID groups marked Claude clients together. A fingerprint
collision merges turns and grants no extra capacity or permission.

A sibling takes the next round after its last pending or running command.
A new root joins the latest active round, respecting older pending rounds
and a vacancy already owed to a waiter. Earlier pending rounds go first.
Running jobs need no further grant. Only one wrapper scans physical slots,
and it checks the order again at handoff. A waiter can stop yielding after
two actual handoffs or two one-second checks with unused capacity. An
already paused gate holder can still stall the queue. There is no strict
FIFO, starvation bound, preemption, or CPU-time accounting here.

**Resource budget.** The [policy](../../packages/cli/internal/cli/budget.go) samples at
registration and again at admission. Linux uses CPU count, available RAM,
one-minute load and visible cgroup v2 limits up to the mounted root.
macOS uses CPU count, one-minute load and VM pressure. A high load
(above twice the CPU count) or memory warning permits at most two new
concurrent jobs. Low available RAM (under 512 MiB), critical VM pressure
or low cgroup headroom (under 10% or 256 MiB) limits admission to one.
Existing work continues. Missing readings leave the other checks in place.
A rejected grant drops its slot before retrying after 50 ms.

The default ceiling is three on hosts with at least four CPUs and two
otherwise, further limited by available CPUs at launch. A configured
ceiling survives upgrades. Eligible Go and Cargo children receive a
per-command worker hint. Quiet queues may round up their share. When a balanced Go build would
otherwise get one worker and the split has a remainder, it can use two.
The aggregate worker count can exceed the CPU count. Explicit user
controls take precedence. The wrapper sets no hard OS resource quota.

The admission lock is released before launch. The wrapper keeps its
physical slot, running ticket and installation lease until the child exits.
Kernel locks disappear with the wrapper. Only status processes may reopen
the session file because closing a second descriptor drops that process's
record locks. `AK_AUTO=fixed` shares the same physical slots but skips
adaptive budgets and turns. See [agent setup](../guides/agents.md#manage-the-queue)
and the earlier [handoff measurement](../../benchmarks/README.md#local-agent-handoff).

## Live pool path

```text
  ak run       ┌─ attached request + stdio ───────┐
     │         │                                  ▼
     └─────────┤                       one Ripsaw event loop
               │                          │ account, choose, debit
               └─ stock CLI + helper ─────┘
                                          ▼
                                 supervised foreground task
```

1. The caller separates options at the first literal `--`. A direct call
   or an inherited grant uses the caller's execution context. Nested resource
   requests fail before they can wait on their own parent.
2. The [adapter](../adapters.md) builds at most one live command vector. Version
   and concurrency settings come from the operator. It never probes a
   possibly side-effecting wrapper with an extra invocation.
3. The client checks the endpoint, the installed Go build metadata and the
   server build. Passive reads and cancellation use two small operations
   from the [pinned v0.5.7 wire protocol](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/cmd/ripsaw/wire.go).
   A live status read never starts a process. A lookup after completion
   can invoke the backend's read-only history command.
4. With an active optimized server, an ordinary local command sends a single
   [attached request](../../packages/cli/internal/backend/submit.go) over a Unix socket.
   The kernel peer PID must match the preflight answer. SCM_RIGHTS carries
   stdin, stdout and stderr. The private byte payload contains the absolute
   executable and NUL-delimited argv. The server validates it, replaces the
   public representation with `ak _exec` and retains the actual vector on
   the client object. Acceptance and the terminal result use that socket.
   The upstream free-space check can send a wait notice before acceptance.
   It cannot extend the handshake deadline or substitute for a receipt.
5. Stock servers, locks and Cargo jobservers use the original `ripsaw run`
   client and an exec helper. This preserves descriptor inheritance for
   jobserver tokens and advisory locks. The helper removes the encoded
   arguments from the environment, checks macOS pressure, takes a requested
   lock without blocking and execs the target. No shell is inserted.
6. The caller receives the original exit code or a backend error. Status
   correlates only recognized AgentKernel labels and names. A terminal
   receipt comes from [Ripsaw history](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/cmd/ripsaw/history.go).
   A dropped or rotated receipt leaves the outcome unknown.

## One optional extension

The [build recipe](../../packages/cli/pool/build.py) asks Go for the pinned v0.5.7 module.
It checks the expected module digest, recomputes the
[Go directory hash](https://pkg.go.dev/golang.org/x/mod/sumdb/dirhash#Hash1)
over the cached archive, and applies a [version-specific patch](../../packages/cli/pool/ripsaw.patch)
in a fresh directory. The patch is applied to an exact source revision.
The Go module cache is never edited. The stock executable remains available.
Only the server changes when the operator starts `ak serve` on the normal
endpoint. A running pool and a second claimant cannot both own its listener.

**Admission.** The original scheduler caps starts on host idle as well
as its private CPU budget. A saturated host can serialize two independent
jobs even when the pool has room for both. In the balanced profile, a
[bounded exception](../../packages/cli/pool/_policy/agentkernel.go) applies only when the
host-idle test alone would prevent another start. It requires exactly one
live managed job, a managed candidate that fits the free budget including
its learned launch charge, a budget and live limit of at least two, and
available pressure and host observations. A cancellation, missing task
reading, active solo, protected turn or pressure guard prevents borrowing.
The host reading must be at most the larger of 250 ms and three sampling
periods old. Job caps, label limits, memory, disk pacing and space checks
still run. Ordinary unborrowed starts retain upstream charging semantics.

The loop also observes its own timer delay. Two consecutive delays of at
least 20 ms suspend borrowing. Four healthy observations re-enable it.
This local congestion signal does not measure another application's
latency. The evaluation uses an independent foreground process.

**Fairness.** A random 128-bit attempt ID travels in the run name. The
job label stays stable for learning and cancellation. With session
grouping the stock client uses one project per project/root pair. The
extension restores the outer project and keeps a second service counter
for the root. Unspecified roots share one managed account per project.
Every provisional and reconciled CPU charge updates all three levels.
A two-second half-life matches the parent account. A new job from an
existing root cannot reset the root's service. Within one root the
ordinary per-job comparison still breaks ties. Named resources keep
their cross-project label and limit of one.

During a busy period the first start can leave a borrowed second slot
available for a different root until the initial task's first usable CPU
reading. A timer tick too early to measure that task cannot spend this
grace. It never holds an ordinary native slot. With operator permission,
one marked interactive command can pass eligible ordinary work. With
both classes still eligible, the next turn belongs to ordinary work.
Reserved turns and exclusivity come first. Grants are non-preemptive.
Only a successful launch advances these preference and overlap counters.
A failed launch still follows upstream failure accounting.

**Launch.** For a compatible local attached task on Darwin the server
uses [posix_spawn](../../packages/cli/pool/_server/launch_darwin.go) with a new session,
the requested directory, explicit stdio, a cleared signal mask and
close-on-exec by default. Linux retains the cgroup-aware launcher. The
existing wait4 loop owns reaping, cancellation, timeouts and metering.
The server never tries a second launcher after an attempted spawn.
A configurable nice increment applies only to new, noninteractive managed
children. Its success counter indicates that the OS call succeeded.
It cannot establish the priority of every descendant.

## Safety and limits

| Invariant | Implementation | Observable limit |
| --- | --- | --- |
| One launch per request | One attached task, no detach, retry or shell interpolation | Loss of the server can leave a running target. The client never decides to repeat it. |
| No stale cancellation | Open a connection first, match its kernel peer PID against a fresh status, require a unique request, and send ID plus label over that same connection. Check the exact terminal receipt. | An unknown state is an error. Cooperative participants can forge metadata. |
| No split admission | Ripsaw owns the queue, measurement and debit. The CLI only submits fixed options. | Current host idle cannot predict concurrent submissions. |
| Named exclusivity | Stable cross-project job with `--max-job 1`. A nonblocking advisory lock protects a surviving writer across a pool restart. | The extra guard requires a local filesystem with working flock and a foreground program that keeps inherited descriptors. |
| Estimates stay estimates | `--memory` becomes a pinned need, `--disk` targets the working filesystem. No generated memory maximum. | The stock pool can admit a first job without a free-memory check. A macOS watchdog may still kill a runaway task. |
| No hidden history service | Only the existing pool can retain performance samples. | A fresh pool directory starts empty. Stock learning can occur during a trial. Offline replay never reads that history. |

The [operations guide](../operations.md) covers permission boundaries, exit
codes, recovery and rollback. No SSH, remote work stealing, GPU scheduling,
daemon supervision, project dependency inference or business-level diagnosis
is part of this implementation.

## Why these rules

| Evidence | Decision | Boundary |
| --- | --- | --- |
| [Ripsaw scheduling code](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/internal/pool/pool.go#L645-L779) and [learned startup charge](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/internal/pool/learned.go) | Reuse its project accounting and immediate startup debit. Retain the stock project comparison and charge roots at the same update sites. | A cold charge is independent of a Playwright worker count. |
| [ToolSched, §3.3](https://arxiv.org/html/2611.05269v1) | In replay, account for new claims invisible to the sampling window and separate CPU service from memory peaks. | The paper uses different sampling and prediction policies. Its performance figures do not measure this binary. |
| [AgentCgroup](https://arxiv.org/abs/2602.09345) | Preserve the command and process family as the measurement boundary. Test cancellation of children. | Linux kernel isolation and agent workloads differ from a local macOS session. |
| [Google, Large-scale cluster management with Borg](https://research.google/pubs/large-scale-cluster-management-at-google-with-borg/) | Expose admission decisions, runtime measurements and enforcement as distinct capabilities. Keep simulation independent of execution. | A cooperative local pool cannot promise the process isolation or failure recovery of a managed cluster. |
| [Google, The Tail at Scale](https://research.google/pubs/the-tail-at-scale/) | Measure a foreground tail percentile alongside completed background work, including startup and queue delay. | A local probe is a proxy. A low probe P95 alone cannot establish editor responsiveness. |
| [UC Berkeley, Dominant Resource Fairness](https://www.usenix.org/conference/nsdi11/dominant-resource-fairness-fair-allocation-multiple-resource-types) | Distinguish CPU accounting, capacity constraints and allocation fairness. | The replay score counts CPU service. No DRF guarantee applies to unknown, non-preemptive local commands. |
| [qex bounded bypass](https://github.com/stephenc/qex/blob/dc0ad26a84875c8e9d4b9bcb7bc195a707b45301/src/sched.rs#L1499-L1545) and [Slurm backfill](https://slurm.schedmd.com/sched_config.html) | Replay can bound how often a later request takes a constrained resource. | Without trustworthy job durations there is no guaranteed start time. |

## Promotion rule

The [simulator](../replay.md) has its own entry point and no execution path.
Changing its policy cannot change a live run. The live server never
selects worker counts from the replay model. The extension addresses a
[measured serialization problem](../benchmarks/evaluation.md) and remains opt-in.
Use the [paired controls](../../benchmarks/compare.md) and the
[follow-up results](../benchmarks/performance.md) before changing a default.
A speed comparison must include failed work, foreground latency, useful
throughput and tuned native settings. The operator can drain the server
and resume the stock path without migrating application data.
