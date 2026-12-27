<h1 align="center"><picture><source srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@ef541ae6ae465e244957d66fe7eec098a2734dbb/docs/assets/agentkernel.svg" type="image/svg+xml"><img src="docs/assets/agentkernel.svg" alt="AgentKernel" width="100%"></picture></h1>

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI on main"></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-1.24%2B-007d9c?logo=go&amp;logoColor=white" alt="Go 1.24+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-117766" alt="MIT license"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> &nbsp; / &nbsp;
  <a href="#quick-start">Start</a> · <a href="docs/progress.md">Progress</a> · <a href="docs/performance.md">Results</a>
</p>

**AgentKernel coordinates build and test commands from coding agents on one machine.**
When a build fans out into ten jobs, another session can still get a turn.
Callers keep their standard streams and exit codes. A shared resource key
can keep two writers out of the same build directory.

> [!NOTE]
> **Development preview.** The latest measured build is RC2. The current
> source includes additional protocol fixes. See [what shipped in each build](docs/progress.md)
> and the [live CI run history](https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml).

## Quick start

On macOS or Linux, build from source with Go 1.24+, Python 3.9+, Git and Make. On macOS, install
the Xcode Command Line Tools. The first build fetches pinned Ripsaw sources.

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
make setup
```

`make setup` builds three programs in `bin/` and runs `ak doctor`.
Use the same checkout in both terminals. Only share a pool between callers
with **equivalent permissions and sandbox rules**. The pool starts the
command. Review [the trust boundary](SECURITY.md) before using `--trust-pool`.

**Terminal A** · On an idle endpoint, start the optional scheduler in the
foreground. This example uses the 200 ms sampling interval from the RC2 tests.

```sh
./bin/ak serve --sample=200ms --ak-interactive=true
```

**Terminal B** · Submit tests and a short check from different root sessions.

```sh
./bin/ak run --trust-pool --session build --group-by session -- go test ./... &
build_pid=$!
./bin/ak run --trust-pool --session review --group-by session \
  --transport attached --interactive -- git status --short --branch
wait "$build_pid"
./bin/ak status --json
```

Look for `"pool_version":"akpool-v1"`. Once all clients have finished, stop
the server with `./bin/ripsaw stop`. A plain `ak run` on a cold endpoint
starts stock [Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/v0.5.7).
Use `--transport attached` to require a running optimized pool.
[Server settings and rollback →](docs/operations.md)

## What the pool controls

| Need | Use | Behavior |
| --- | --- | --- |
| Fair turns across sessions | `--session ROOT --group-by session` | Siblings share recent CPU charges within their project on the optimized pool. |
| A short, approved check | `--interactive` | One eligible check can pass ordinary work. With both waiting, ordinary work gets the next turn. |
| One writer at a time | `--lock build-dir` | Callers using the same key across projects take turns. Keep this separate from session grouping. |
| Resource estimates | `--memory 2GiB --disk 1GiB` | Declare expected demand for admission. These values do not enforce hard limits. |
| Inspect or cancel | `ak status`, `ak why ID`, `ak cancel ID` | Use the full request ID. Verify the original attempt before retrying after a disconnect. |

Use a stable session key for all children. Unknown commands keep their
arguments. Only commands explicitly submitted to the pool participate.
[Launcher examples](examples/launchers.md) · [Scheduling design](docs/design.md)

<details>
<summary><strong>Preview Cargo and Playwright limits without starting either tool</strong></summary>

```sh
./bin/ak run --dry-run --cargo-jobs 4 --tool-version 1.101.0 -- cargo build
./bin/ak run --dry-run --workers 2 --tool-version 1.62.1 -- playwright test
```

For real commands supply the installed version. Cargo can borrow jobserver
tokens up to its cap. Playwright receives a fixed worker count. Explicit
native flags take precedence. A new Cargo jobserver or a named lock uses
the descriptor-preserving helper. [Adapter rules](docs/adapters.md)

</details>

<details>
<summary><strong>Replay a decision offline</strong></summary>

```sh
make build
./bin/ak replay examples/replay/mixed.json
```

The fixture starts jobs in the order `a → b → d → c`. It selects three
workers for `b` while keeping its full 12 GiB memory claim. Automatic
cross-tool worker selection is limited to [offline replay](docs/replay.md).

</details>

## Measured results

The RC2 profile completed **4,230 of 4,230 commands** across six scenarios on
one busy Apple silicon Mac. The first burst study lost 44.28% of throughput
against direct execution. In a separate 600-block study the gap was **1.73%**.
The table compares RC2 with tuned stock Ripsaw in the same randomized blocks.

| Metric | Paired change | 95% interval |
| --- | ---: | ---: |
| Two-command burst throughput ↑ | **+7.65%** | +6.26% to +8.72% |
| Small session wait P95, 10-to-1 fanout ↓ | **−59.28%** | −62.56% to −53.19% |
| Interactive return P95 vs per-root scheduling ↓ | **−51.43%** | −59.46% to −36.08% |
| Independent foreground P95, burst ↓ | +6.18% | +1.31% to +13.22% |
| Independent foreground P95, stream ↓ | +13.92% | +0.78% to +28.51% |

> [!WARNING]
> **Foreground latency missed the 5% target.** A managed interactive request
> can finish sooner while an unrelated application waits longer. Use
> `--ak-burst=false` for stricter host-idle checks if responsiveness matters
> more than overlap. This can serialize background work.

The advantage over a dedicated native foreground account was inconclusive.
The earlier RC1 study found a 26.54% throughput gain on Git and gofmt.
Cargo and Chromium measured +0.99% with a 95% interval spanning zero.

[Full results](docs/performance.md) · [Raw measurements](bench/results) · [Reproduction](bench/compare.md) · [Original study](docs/evaluation.md)

## Development

```sh
make ci
```

This runs local tests, race detection, fuzzing, evidence checks, reproducible
cross-builds and a native package smoke test. Use `make evidence` to
recompute recorded results, or `make perf` for a fresh diagnostic after setup.

[Progress](docs/progress.md) · [Contributing](CONTRIBUTING.md) · [Changes](CHANGELOG.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [MIT](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

This local scheduler is independent of [thrashr888/agentkernel](https://github.com/thrashr888/agentkernel).
