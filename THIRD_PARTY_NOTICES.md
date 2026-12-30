# Third-party notices

AgentKernel uses the Go standard library. For foreground scheduling it
interfaces with the separately installed
[Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6)
CLI and local protocol. The optional server recipe includes a source patch
derived from that revision and local Go extensions. It retrieves the exact
upstream module at build time. The portable CLI archive includes the
recipe. The native runtime additionally contains the stock Ripsaw
executable and an AgentKernel-modified server. The following upstream
notice accompanies both forms. No upstream source tree is bundled.

Executables include compiled portions of the Go standard library and
runtime. The [Go license](licenses/Go.txt) is included in both archives.

Cargo, Playwright, Chromium and the external test suites are optional local
tools or evaluation inputs. No test-runner binaries, browsers or upstream
source trees are bundled. The [adapter guide](docs/adapters.md) identifies
the upstream behavior these integrations rely on.

## Ripsaw

MIT License

Copyright (c) 2026 Steve Shreeve

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Orca

The optional Node SQLite entry adapts the write transaction helpers from
[Orca at 8a238481](https://github.com/stablyai/orca/tree/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db).
Copyright (c) 2026 Lovecast Inc. The [MIT license](licenses/orca-MIT.txt)
covers the adapted code.

`packages/store/transaction.js` combines the begin, commit and rollback
functions in [lifecycle-transition.ts](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/lifecycle-transition.ts#L16-L50)
with the [synchronous runner](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/lifecycle-write-transaction-runner.ts).
It uses a fixed savepoint name, supports writes only and rejects asynchronous
callbacks. The caller owns the outer transaction and all external effects.
The [origin tests](https://github.com/xxwtiancai/AgentKernel/blob/bffb423377da5c65fedfba17291b537201bd2462/tests/store/origin.test.mjs) cover nested writes and
automatic rollback. They require Node 24 and its built-in SQLite module.

The [source inventory](https://github.com/xxwtiancai/AgentKernel/blob/3efcb0dbcdc013af8b4b098a7b71d618d60f7fde/docs/architecture/coordination/evidence/source-reuse.tsv)
records the three upstream helper digests. The runner's SHA-256 is
`108b022b0754c138a9d11762cb3ec3deb5d91ad83c9d10c9e345bfabc90c115f`.
Recheck the upstream [outer rollback](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/dispatch-context/db-task-dispatch-invariant.test.ts#L74-L100),
[inner failure](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/messages/message-batch-atomicity.test.ts#L85-L114)
and [aborted mail write](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/workers/turn-stops/worker-background-waits.test.ts#L346-L361)
cases when updating the port.

The v2 follow-up and mailbox entries adapt three more files from the
same Orca revision under the same MIT license. The host supplies an
authorized snapshot and owns database reads, leases and actual delivery.

- [worker-follow-up-plan.ts](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/dispatch-context/worker-follow-up-plan.ts#L15-L93)
  supplies the successor and resource ownership rules in `packages/core/lineage.js`.
- [message-priority-order.ts](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/messages/message-priority-order.ts#L1-L17)
  and [role-mailbox-filtered-selection.ts](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/messages/role-mailbox-filtered-selection.ts#L83-L118)
  supply the priority order and audience merge in `packages/core/mailbox.js`.

## Paseo workflow routing

The portable route selector adapts the transition and loop handling in
[Paseo 45e16b0b](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/workflows/src/internal).
Copyright (c) 2025-present Mohamed Boudra.
The [Apache 2.0 license](tests/origin/g5/PASEO-LICENSE.txt) accompanies the
Node package. Changes include input validation, own-key checks, iterative
loop guards and copied results.
