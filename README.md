<p align="center">
  <a href="#quick-start">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@96a4787ab7dbba2fba924e782bee31f4d42b2a71/docs/assets/queue.svg">
      <img src="docs/assets/queue.svg" width="100%" alt="AgentKernel demo. Make build and test run together. Check waits until build finishes.">
    </picture>
  </a>
</p>

<p align="center">
  <strong>AgentKernel queues builds and tests for Codex and Claude Code.</strong><br>
  Two jobs run at a time by default. A third waits for a free slot.
</p>

<p align="center">
  <a href="#quick-start"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" alt="" width="20" height="16" align="absmiddle">Start</a> &nbsp;
  <a href="docs/agents.md"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" alt="" width="20" height="16" align="absmiddle"> Guide</a> &nbsp;
  <a href="#benchmarks"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" alt="" width="20" height="16" align="absmiddle">Results</a> &nbsp;
  <a href="README.zh-CN.md"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/globe.svg" alt="" width="20" height="16" align="absmiddle"> 中文</a>
</p>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" alt="" width="35" height="28" align="absmiddle">Quick start

Try the queue **without changing your settings**. On macOS or Linux, use Go 1.24+, Git, Make and Python 3.9+.

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
make demo
```

Watch `make check` go from `waiting` to `running` and look for **`3/3 done`**. The [demo](examples/queue_demo.py) runs three sample Make targets in a temporary workspace, then removes it. No agent account required.

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/terminal.svg" alt="" width="35" height="28" align="absmiddle">Codex and Claude Code

**Enable once** in the checkout. This updates your shell or Codex configuration and adds one Claude Code startup hook. [See exactly what changes](docs/agents.md#settings-and-rollback).

```sh
./bin/ak auto install
./bin/ak auto status
```

**Restart your clients.** In your own project, ask either agent to run `npm test`, `make build` or `pytest` as usual. Matching commands share two slots and stay in the original sandbox. No `ak run` prefix or server needed.

<details>
<summary><strong>Verify, change the limit or uninstall</strong></summary>

Check the `Tools` line in `auto status`. In a project with a `test` target, ask the agent to run the following command. Look for `mode=local` and `waited_ms` on stderr.

```sh
AK_AUTO_TRACE=1 make test
```

- **Skip once** with `AK_AUTO=0 make test`.
- **Run one at a time** with `./bin/ak auto install --slots 1`.
- **Remove the integration** with `./bin/ak auto uninstall`.

Wait for queued and running jobs to finish before changing the limit or uninstalling. Restart the clients afterward. Absolute paths and `python -m pytest` bypass these entry points. [Supported commands](docs/agents.md#coverage)

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" alt="" width="35" height="28" align="absmiddle">Benchmarks

**How long until the next job starts?** With both slots busy, we released one job and timed the next one entering its Make target. Each runner compared the previous and updated local scheduler in 60 paired trials.

<p align="center">
  <a href="docs/assets/handoff.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@96a4787ab7dbba2fba924e782bee31f4d42b2a71/docs/assets/handoff.svg">
      <img src="docs/assets/handoff.svg" width="100%" alt="Two-slot handoff P95 fell from 26.514 to 6.459 ms on Linux and from 41.572 to 16.982 ms on macOS.">
    </picture>
  </a>
</p>

For a batch of 12 Git checks, median time fell **32% on Linux** and **17.74% on macOS**. This test measures local commands. It says nothing about model response times.

[Results and intervals](docs/progress.md) · [Method](bench/README.md#local-agent-handoff) · [GitHub Actions run](https://github.com/xxwtiancai/AgentKernel/actions/runs/52129652384)

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" alt="" width="35" height="28" align="absmiddle">Run your own commands

Need to share a build directory or give a short check priority? The [optional pool](docs/usage.md) adds named locks, per-session accounting and interactive turns.

<details>
<summary><strong>Try a shared lock in a private pool</strong></summary>

From the checkout, build the backends and run the lock example. On macOS, install Xcode Command Line Tools first. The initial build downloads the pinned Ripsaw source.

```sh
make setup
./examples/lock-demo
```

<p align="center">
  <a href="examples/lock-demo">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/lock-demo.svg">
      <img src="docs/assets/lock-demo.svg" width="100%" alt="The build holds the target lock. The check waits, acquires it after release and reads ready.">
    </picture>
  </a>
</p>

The reader waits for the writer to release `target`, then reads `ready`. Only use `--trust-pool` when all clients and the server share [the same permissions and sandbox rules](SECURITY.md#trust-boundary).

[Two-terminal guide](docs/usage.md) · [Launchers](examples/launchers.md) · [Pool settings](docs/operations.md) · [Cargo and Playwright](docs/adapters.md)

</details>

<details>
<summary><strong>Pool benchmarks · RC2 vs tuned Ripsaw</strong></summary>

The optional pool completed all 4,230 managed commands on one busy Apple silicon Mac. This separate study used the 200 ms profile. Throughput rose, but both independent foreground probes exceeded the 5% latency budget.

<p align="center">
  <a href="docs/assets/benchmarks.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/benchmarks.svg">
      <img src="docs/assets/benchmarks.svg" width="100%" alt="Throughput rose 7.65% in bursts and 7.90% in streams. P95 fell 59.28% for short job waits and 51.43% for interactive return. Foreground probe P95 rose 6.18% and 13.92%, respectively.">
    </picture>
  </a>
</p>

<p align="center">
  <a href="docs/assets/intervals.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/intervals.svg">
      <img src="docs/assets/intervals.svg" width="100%" alt="Paired changes and 95% confidence intervals against tuned Ripsaw. Both foreground intervals span the 5% limit.">
    </picture>
  </a>
</p>

[Full report](docs/performance.md) · [Raw observations](bench/results) · [Reproduce](bench/compare.md)

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/flag.svg" alt="" width="35" height="28" align="absmiddle">Project status

**Development preview** · macOS and Linux · [Progress](docs/progress.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-1.24%2B-087e91?logo=go&amp;logoColor=white" alt="Go 1.24+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-dd5125" alt="MIT"></a>
</p>

<sub>This scheduler is independent of <a href="https://github.com/thrashr888/agentkernel">thrashr888/agentkernel</a>.</sub>
