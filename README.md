<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/agentkernel-dark.svg">
    <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/agentkernel.svg">
    <img src="docs/assets/agentkernel.svg" width="378" alt="AgentKernel">
  </picture>
</p>

<p align="center"><strong>One local queue for your agents’ builds and tests.</strong></p>

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-1.24%2B-087e91?logo=go&amp;logoColor=white" alt="Go 1.24+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-dd5125" alt="MIT"></a>
</p>

<p align="center">
  <a href="#quick-start"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" width="20" height="16" align="absmiddle" alt="">Start</a> &nbsp;
  <a href="docs/usage.md"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" width="16" height="16" align="absmiddle" alt=""> Guide</a> &nbsp;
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

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" width="26" height="26" align="absmiddle" alt=""> When to use it

Use **AgentKernel** when several agents or terminals share a machine and
compete for CPU time or the same files. Give them one queue by wrapping
the commands you want to coordinate.

- **One agent queues ten tests.** With `--group-by session`, its jobs share one CPU account, giving other sessions a turn.
- **You're waiting for a quick check.** Mark it `--interactive` to request the next eligible turn without interrupting a running build.
- **Two jobs touch the same output.** Use the same `--lock` on readers and writers so only one runs at a time.

Use [automatic setup](#codex-and-claude-code) for everyday builds, or
`ak run` for explicit scheduling. If you run one build at a time, the tool's
own concurrency controls are usually enough.

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" width="35" height="28" align="absmiddle" alt="">Quick start

On **macOS or Linux**, install Go 1.24+, Python 3.9+, Git and Make. macOS also
needs Xcode Command Line Tools.

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
make setup
./examples/lock-demo
```

The [demo](examples/lock-demo) starts a private pool and cleans up after
itself. Look for `check   waiting   target`, then `check   output    ready`.
The reader waited for the writer to release the lock. No service stays running.

### Codex and Claude Code

After building, run this **once** from the checkout in your usual terminal.

```sh
./bin/ak auto install
```

Restart both clients. Ask either agent to run `make test`, `npm run build`
or `pytest` as usual. Matching commands share two local slots and keep
their original sandbox. No server or `--trust-pool` is needed.

Run `./bin/ak auto status` to see detected tools and occupied slots.
After jobs finish, run `./bin/ak auto uninstall` to remove the integration and its private files. [Coverage, verification and pool mode](docs/agents.md)

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/terminal.svg" width="35" height="28" align="absmiddle" alt="">Run your own commands

Use this optional pool for session accounting, interactive turns or named locks.

**Terminal A** · From the AgentKernel checkout, check for a running pool.

```sh
./bin/ak status --json
```

If `running` is false, start the optimized pool and leave this terminal
open. If a pool is already running, [check the active server](docs/operations.md#select-the-server)
before changing anything.

```sh
./bin/ak serve --ak-interactive=true
```

**Terminal B** · In the same checkout, wrap your usual `go test -count=1 ./...` command.
Run managed commands only when the pool and all callers have
[equivalent permissions and sandbox rules](SECURITY.md#trust-boundary).
The command after `--` runs in the caller’s working directory.

```sh
./bin/ak run --trust-pool --session tests --group-by session \
  -- go test -count=1 ./...
```

**Another agent or terminal** · While the suite runs, submit a short
check under a different session name. Git prints the current branch.
Use the same name for later commands from that session.

```sh
./bin/ak run --trust-pool --session review --group-by session \
  --interactive -- git status --short --branch
```

**Use your own repo.** In each terminal, run `export PATH="$PWD/bin:$PATH"`
from the trusted AgentKernel checkout, then change to your project. Use
`ak` instead of `./bin/ak` and put your normal command after `--`. In an agent
launcher, wrap the approved tool call at the point where it starts the process.

Check `ak status` for live work and `ak why ID` for a wait reason. Once all
callers are done, verify `runs` is empty and `other_runs` is zero with
`ak status --json`. Stop the pool you started with `ripsaw stop`.
An ordinary managed command can start [stock Ripsaw](https://github.com/shreeve/ripsaw/tree/v0.5.7)
if the optimized server is absent.

[**Walkthrough with two terminals**](docs/usage.md) · [Shell and Python launchers](examples/launchers.md) · [Server settings](docs/operations.md) · [Scheduling](docs/design.md)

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
