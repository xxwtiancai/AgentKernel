# B6 native callback queue for P48

This [Actions job](../../../../.github/workflows/p48-origin.yml) fixes A0 for the [Agentbox callback case](../../../../docs/roadmap/agentkernel-v2-projects.md#p48) and [P48.E03](../../../../docs/architecture/coordination/coverage/p44-p63.md). The only claim under test is that callbacks complete, fail, time out or encounter backpressure as specified. The comparison uses the [same-work rules](../../../../docs/architecture/coordination/evidence/comparisons.md) and [F08 and F18](../../../../docs/roadmap/test-spec-agentkernel-v2.md).

## Source and scope

The job verifies [Agentbox 1.1.0](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/package.json), its [MIT license](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/LICENSE), the public export and the [FairScheduler source](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/scheduler/scheduler.ts). It copies the unchanged class into a private runner directory beside the original license. Node 24.14.0 uses its [built-in TypeScript transformation](https://nodejs.org/download/release/v24.14.0/docs/api/typescript.html#type-stripping) for constructor parameter properties. The scheduler needs no installed packages. The observation process has an empty home, a private network namespace, read access only to its input directory, and no model, credentials or service.

The original entry has global and per-tenant **execution** limits. Its **waiting** limit applies across tenants. The tenant backlog case records the consequence of a single tenant taking both waiting positions. A separately configurable waiting cap per tenant is unavailable at this entry. No result here establishes that stronger guarantee, session recovery or cross-process resource ownership.

## Fixed workload

[inputs.mjs](inputs.mjs) supplies seven cases. The first letter of each job ID identifies its tenant. A barrier holds every callback until the observed release. All offers after the initial holders occur in one turn. One event-loop turn lets immediate submissions settle before release. The timeout case first waits for the queued request to expire.

| Case | Required external observations |
| --- | --- |
| `round-robin` | H holds the only slot. A submits 100 jobs before B submits 100. After release, every two consecutive starts select both tenants. Each tenant retains FIFO order. |
| `full-idle` | A1 runs, A2 fills the queue, A3 encounters a full queue. B1 starts on the second free slot before A1 exits. |
| `zero-wait` | A1 and B1 run. Both the per-tenant overflow A2 and the global overflow C1 receive a full-queue error without running. |
| `global-full` | A1 and B1 hold two slots. A2 and C1 occupy the two waiting places. D1 must be refused. |
| `tenant-backlog` | A1 holds one slot. Both A2 and A3 wait, leaving B1 no place. |
| `expire` | B1 reaches its 150 ms waiting limit while A1 still runs. C1 gets its queue place and runs after release. Only B1 times out. |
| `callback` | A1's async callback rejects with the original error. A2 and B1 still complete. |

Each case has a five-second watchdog and a limit of 1,000 observations. The longest trace has 805 observations. The timeout check allows 2 ms of clock granularity at the lower bound. All other progress depends on recorded events. [judge.mjs](judge.mjs) checks callback starts, exits and caller receipts after the observation process exits. It enforces the two execution limits without reading the scheduler's own counters. [controls.test.mjs](controls.test.mjs) tests the judge with damaged traces before the native class is loaded.

## Reproduce and compare

Run **P48 native FairScheduler callback baseline** on the development branch. Retain the workflow commit, `environment.txt`, inputs, controls, all six pairs of JSONL and time records, `measures.json`, `verdict.json`, and digests. Each process first runs the seven cases cold and then repeats them warm with fresh queues. The raw event clock is monotonic milliseconds since the start of the case. Each record gives the event kind, job ID, elapsed time and optional result. The observer also records per-job submission-to-receipt time and longest callback wait. Whole-process time and peak RSS include Node startup, TypeScript transformation, both passes and recording overhead. Deliberate waiting dominates this small workload. No latency or throughput comparison follows from these samples.

The measured native source delta is the empty upstream patch. The comparison binding, common workload, judge and temporary setup are test inputs. The job reports the binding line count separately. If every native check passes, A1 reuses A0 on this common scope. The native production addition is then zero. A percentage reduction has no denominator. If any check fails, retain all failed observations and leave A1 unresolved.

Before introducing B, archive the native commit, run link, verdict and input digests. A later comparison must reuse the exact cases, barriers, error distinctions, independent judge, resource limits and counts. Replace only the subject binding. Account for any additional production logic and configuration. Repeat A and B in alternating order on the same runner for at least five pairs. Keep failures and raw elapsed times. B6 does not establish the migration targets of the three production hosts.
