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
  <a href="#quick-start"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" width="20" height="16" align="absmiddle" alt="">Start</a> &nbsp;
  <a href="docs/operations.md"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" width="16" height="16" align="absmiddle" alt=""> Docs</a> &nbsp;
  <a href="#benchmarks"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" width="20" height="16" align="absmiddle" alt="">Results</a> &nbsp;
  <a href="README.zh-CN.md"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/globe.svg" width="16" height="16" align="absmiddle" alt=""> 中文</a>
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

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" width="35" height="28" align="absmiddle" alt="">Quick start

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

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/terminal.svg" width="35" height="28" align="absmiddle" alt="">Run your own commands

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

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" width="35" height="28" align="absmiddle" alt="">Benchmarks

RC2 completed **4,230 / 4,230** managed commands across six scenarios on
one busy Apple silicon Mac. The chart compares its 200 ms profile with
tuned stock Ripsaw.

<p align="center">
  <a href="docs/assets/benchmarks.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/benchmarks.svg">
      <img src="docs/assets/benchmarks.svg" width="100%" alt="Throughput rose 7.65% in bursts and 7.90% in streams. P95 fell 59.28% for short job waits and 51.43% for interactive return. Foreground probe P95 rose 6.18% and 13.92%, respectively.">
    </picture>
  </a>
</p>

**Throughput improved, but foreground latency missed the target.**
Both independent probes exceeded the 5% P95 budget. Use `--ak-burst=false`
for a stricter host-idle check. Background jobs may then run one at a time.

<details>
<summary>View paired changes and 95% confidence intervals</summary>

Bars show each configuration’s measured values. Throughput and probe
percentages use the median change across matched blocks, so they can
differ from the ratio of the bars. Session changes compare P95s.
The first measures how long one short job waits against ten jobs from
another session. The second measures time to return an interactive check
against stock scheduling grouped by session.

<p align="center">
  <a href="docs/assets/intervals.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/intervals.svg">
      <img src="docs/assets/intervals.svg" width="100%" alt="Paired changes and 95% confidence intervals against tuned Ripsaw. Both foreground intervals span the 5% limit.">
    </picture>
  </a>
</p>

Dots show changes relative to tuned stock. Lines show 95% confidence
intervals from 2,000 bootstrap resamples of paired blocks. Left of zero
means a decrease and right means an increase.

</details>

[Full results and confidence intervals](docs/performance.md) · [Raw data](bench/results) · [Reproduce](bench/compare.md)

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/flag.svg" width="35" height="28" align="absmiddle" alt="">Project status

**Development preview.** The measurements above belong to RC2. Current
source includes later protocol checks. Automatic cross-tool worker selection
remains in [offline replay](docs/replay.md). Run `make ci` to verify a checkout
or `make evidence` to recompute the recorded results.

[Progress](docs/progress.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [MIT license](LICENSE) · [Notices](THIRD_PARTY_NOTICES.md)

<sub>This scheduler is independent of <a href="https://github.com/thrashr888/agentkernel">thrashr888/agentkernel</a>.</sub>
