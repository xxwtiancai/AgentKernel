<p align="center">
  <a href="#quick-start">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@b23760fc71c3be8835bbf465618c5b6409f5b327/docs/assets/queue.svg">
      <img src="docs/assets/queue.svg" width="100%" alt="AgentKernel. Codex builds, Claude Code tests and a third command waits for a free slot.">
    </picture>
  </a>
</p>

<p align="center">
  <strong>Keep Codex and Claude Code from starting too many builds at once.</strong><br>
  Two jobs run. The next waits. Your commands stay the same.
</p>

<p align="center">
  <a href="#quick-start"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" alt="" width="20" height="16" align="absmiddle">Setup</a> &nbsp;
  <a href="#codex-and-claude-code"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" alt="" width="20" height="16" align="absmiddle"> Verify</a> &nbsp;
  <a href="#benchmarks"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" alt="" width="20" height="16" align="absmiddle">Results</a> &nbsp;
  <a href="README.zh-CN.md"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/globe.svg" alt="" width="20" height="16" align="absmiddle"> 中文</a>
</p>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" alt="" width="35" height="28" align="absmiddle">Quick start

Use **AgentKernel** when multiple agents build or test on the same machine. The limit applies to supported commands across projects. It leaves chat, model calls and ordinary terminals alone.

**1. Get the code in your terminal**　macOS or Linux · Go 1.24+ · Make

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
```

You can also [download the ZIP](https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/main.zip) and open the extracted directory.

<details>
<summary><strong>Just looking? Try a demo without changing settings</strong></summary>

With Python 3.9+ installed, run this in the AgentKernel directory.

```sh
make demo
```

The [demo](examples/queue_demo.py) runs three sample tasks in a temporary home. `3/3 done` means the demo finished. Your agents are still unconfigured.

</details>

**2. Enable once in the same terminal**

This builds the client, updates your shell or Codex settings and adds one Claude Code startup hook. [Files changed](docs/agents.md#settings-and-rollback).

```sh
make auto-install
```

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/terminal.svg" alt="" width="35" height="28" align="absmiddle">Codex and Claude Code

**3. Restart your agent and open the AgentKernel folder.** Send this message in a new session.

> Run `make -C examples check` and show me the output.

Look for **`AgentKernel active (local)`**. This checks that Make actually entered the queue. Repeat in each client you use.

**Back in your project**, ask for `npm test`, `pytest` or `make build` as usual. No `ak run` prefix or server needed.

<details>
<summary><strong>Seeing “inactive”? Check the client and tool path</strong></summary>

A regular terminal skips the queue. Run the check in a fresh agent session. From the checkout, use `./bin/ak auto status` to check that `make` appears in `Tools`. Rerun `make auto-install` after adding tools, then restart the client.

Commands such as `git status`, `npm install`, `python -m pytest` and absolute paths bypass local scheduling. [All supported commands](docs/agents.md#coverage)

</details>

<details>
<summary><strong>Change the limit, skip once or uninstall</strong></summary>

- **One at a time** · `./bin/ak auto install --slots 1`
- **Skip once** · `AK_AUTO=0 npm test`
- **Remove setup** · `make auto-uninstall`

For setup changes or removal, wait for all jobs to finish, use your regular terminal in the AgentKernel directory, then restart the clients.

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" alt="" width="35" height="28" align="absmiddle">Benchmarks

**How soon does the next job start?** We timed the gap from releasing one of two busy slots to the next Make task starting. Each platform ran 60 paired comparisons of the old and new schedulers.

<p align="center">
  <a href="docs/assets/handoff.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@cd2ceb3101955f66e96b278ecc4f87b69620ed7b/docs/assets/handoff.svg">
      <img src="docs/assets/handoff.svg" width="100%" alt="Two-slot handoff P95 fell from 26.514 to 6.459 ms on Linux and from 41.572 to 16.982 ms on macOS.">
    </picture>
  </a>
</p>

For a batch of 12 Git checks, median time fell **32% on Linux** and **17.74% on macOS**. The timings cover local commands only.

[Full results](docs/progress.md) · [Method](bench/README.md#local-agent-handoff) · [CI run](https://github.com/xxwtiancai/AgentKernel/actions/runs/52129652384)

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" alt="" width="35" height="28" align="absmiddle"> Optional pool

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
