<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/agentkernel-dark.svg">
    <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/agentkernel.svg">
    <img src="docs/assets/agentkernel.svg" width="378" alt="AgentKernel">
  </picture>
</p>

<p align="center"><strong>A local job scheduler for coding agents.</strong></p>

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-1.24%2B-087e91?logo=go&amp;logoColor=white" alt="Go 1.24+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-dd5125" alt="MIT"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> · <a href="docs/operations.md">Docs</a> · <a href="#benchmarks">Benchmarks</a> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="examples/lock-demo">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/lock-demo.svg">
      <img src="docs/assets/lock-demo.svg" width="100%" alt="The build holds the target lock. The check waits, acquires it after release and reads ready.">
    </picture>
  </a>
</p>

**AgentKernel** gives your agents one queue for builds and tests. Use a named lock to keep a check from reading a half-written file, or group jobs by session so a short check gets a turn.

## Quick start

On **macOS or Linux**, install Go 1.24+, Python 3.9+, Git and Make. macOS also
needs Xcode Command Line Tools.

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
make setup
./examples/lock-demo
```

The [demo](examples/lock-demo) starts a private pool, runs two commands and
removes its temporary workspace. Watch `check` wait for `build` to release
`target` before reading `ready`. The illustration above replays that output.

## Run your own commands

Start the optimized pool in one terminal on an idle endpoint.

```sh
./bin/ak serve --ak-interactive=true
```

In another terminal, submit an approved command. Give each root session a
stable name and reuse it for its children. Only use `--trust-pool` when the
caller and server have [equivalent permissions and sandbox rules](SECURITY.md).

```sh
./bin/ak run --trust-pool --session review --group-by session \
  --interactive -- git diff --check
```

- **Share CPU time.** Use `--group-by session` to account for sibling jobs together within their project.
- **Prioritize a quick check.** With `--interactive`, one eligible check can go first. If both classes are waiting, ordinary work gets the next turn.
- **Protect an output directory.** Use `--lock target` on each writer in place of session grouping. Other projects can use the same key.
- **Find a blocked job.** Run `./bin/ak status`, then `./bin/ak why ID` or `./bin/ak cancel ID` with its full request ID.

When all clients finish, run `./bin/ripsaw stop`. Without `ak serve`, an
ordinary managed command can start stock [Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/v0.5.7).
[Pool settings](docs/operations.md) · [Shell and Python launchers](examples/launchers.md) · [How scheduling works](docs/design.md)

<details>
<summary><strong>Cargo and Playwright</strong> · Preview worker limits</summary>

```sh
./bin/ak run --dry-run --cargo-jobs 4 --tool-version 1.101.0 -- cargo build
./bin/ak run --dry-run --workers 2 --tool-version 1.62.1 -- playwright test
```

These previews use sample versions. For a real run, use the installed
version. Explicit native flags win. Cargo uses a jobserver cap and
Playwright receives a fixed worker count. [Adapter rules](docs/adapters.md)

</details>

## Benchmarks

**4,230 of 4,230** managed commands completed across six RC2 scenarios on
one busy Apple silicon Mac. These paired changes compare the 200 ms profile
with tuned stock Ripsaw. Lower P95 is better.

| Workload | Result |
| --- | ---: |
| Two simultaneous commands | **7.65% higher throughput** |
| One short job competing with ten from another session | **59.28% less wait at P95** |
| Interactive check vs per-session scheduling | **51.43% less time at P95** |
| Independent foreground probe during a burst | 6.18% higher P95 |
| Independent foreground probe during a stream | 13.92% higher P95 |

**The tradeoff.** Both independent probe results exceeded the 5% latency
target. Use `--ak-burst=false` for a stricter host-idle check. Background
jobs may then run one at a time.

[Full results and confidence intervals](docs/performance.md) · [Raw data](bench/results) · [Reproduce](bench/compare.md)

## Project status

**Development preview.** The measurements above belong to RC2. Current
source includes later protocol checks. Automatic cross-tool worker selection
remains in [offline replay](docs/replay.md). Run `make ci` to verify a checkout
or `make evidence` to recompute the recorded results.

[Progress](docs/progress.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [MIT license](LICENSE) · [Notices](THIRD_PARTY_NOTICES.md)

<sub>This scheduler is independent of <a href="https://github.com/thrashr888/agentkernel">thrashr888/agentkernel</a>.</sub>
