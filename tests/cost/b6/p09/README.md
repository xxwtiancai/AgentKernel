# B6 P09 parent handoff and settlement control

The [hosted job](../../../../.github/workflows/p09-origin.yml) keeps two kinds of evidence separate. The [frozen P09 scope](../../../../docs/roadmap/agentkernel-v2-projects.md#p09) covers a single execution slot, a retained workspace, authorized continuation and durable settlement after a write failure.

## External Xum observations

The external job checks out [Xum 07f3daad](https://github.com/coder/xum/tree/07f3daad4adea779d4f2a57cd8beccf6bc5917c3) in its own directory on a separate runner. The [host manifest](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/package.json#L11-L19) declares AGPL-3.0-only and Bun 1.4.3. The job verifies the Bun archive, license, lockfile, manifest, configuration and four original test file identities. It provisions only the external host's pinned tools and dependencies, disables installation scripts and checks the tracked source before and after running the [documented test command](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/docs/AGENTS.md#L11-L12). Each suite runs as its own unprivileged process with an isolated network and no model credentials.

Read `process.tsv`, `suites.jsonl` and the individual time files. The [Bun JUnit reporter](https://bun.sh/docs/test/reporters#junit-xml-reporter) supplies the case names and outcomes. The job keeps these observations and source identifiers. The original application, unit tests, setup, generated XML and raw logs stay outside the artifact and the AgentKernel package.

The native suite results only show the assertions the upstream test process exercised. Check the individual titles and skip counts. Missing runtime support, a failed installation or a missing report leaves the corresponding observation open. No external test supplies the matched order trace below. A0 remains unscored for that comparison. There is no inferred cost or reliability advantage over Xum.

## Independent A1 preregistration

The independent job uses Node 24.14.0 and local files only. It does not install Xum, consume Xum test data or import AgentKernel. A single trusted host serializes operations on one private order directory. It supplies the actor, execution backend and attempt. There are no real user profiles or model calls.

1. The billing process reserves one workspace and one execution slot. The child receives a busy response until billing explicitly yields the slot. The workspace remains reserved.
2. The child prices [two order lines](workload.json). Its report and the backend receipt are separate files. The observer checks both files and the actual callback log after each process exits.
3. In a blocked run the observer removes directory write permission before the child attempts the receipt. The operating system must reject the write. The original attempt stays outstanding and cannot resume. A receipt from another backend and another attempt are tested separately. Repair persists the original result without running the pricing callback again.
4. In a lost-response run the child is killed after creating the settlement file and before releasing its slot. A fresh process reconciles against the same receipt.
5. A foreign session must fail to resume the parent. Only the original owner may export the single invoice. The invoice must contain exactly `invoice-358 EUR 15.50\n`. A repeated continuation must produce no new effect.

The order is normal, blocked, lost, repeated three times, followed by two normal runs. The [observer](observe.mjs) launches a fresh process for each operation. The [judge](judge.mjs) checks the complete ordered sequence, statuses, distinct process IDs, markers, receipt origin and invoice contents. Its [damaged traces](controls.test.mjs) run before the first measurement. A missing observation or a failed trial fails the job. The output records the attempted stages even on failure.

Keep `environment.txt`, `cost.tsv`, `controls.tap`, each numbered trace, the receiver files, `verdict.json`, `whole.time` and `SHA256SUMS`. The comparison counts the independent [policy](policy.mjs) in full. Keep [business callbacks and measurement](consumer.mjs) identical for the candidate. If any logic moves into those callbacks, include the added lines in the candidate cost. Process startup, synchronous I/O and observer overhead affect elapsed time. This control covers the stated interruption points under serialized host access. Concurrent coordinators, real workspace identity providers, arbitrary crashes, power loss, P09.U01 and P09.U02 remain outside this observation.
