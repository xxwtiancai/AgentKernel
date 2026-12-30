<h1 align="center">AgentKernel</h1>

<p align="center">
  <strong>Delegate work between agents in your application.</strong><br>
  Track each answer through waits, handoffs and retries. Keep your own agent clients and storage.
</p>

<p align="center">
  <a href="https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&amp;startScript=start&amp;view=preview"><b>Queue lab ↗</b></a> &nbsp;·&nbsp;
  <a href="https://colab.research.google.com/github/xxwtiancai/AgentKernel/blob/main/examples/quickstart.ipynb">Python notebook ↗</a> &nbsp;·&nbsp;
  <a href="docs/api/README.md">SDK guide</a> &nbsp;·&nbsp;
  <a href="docs/README.md">Project map</a> &nbsp;·&nbsp;
  <a href="#connect-cli-agents">Connect CLIs</a> &nbsp;·&nbsp;
  <a href="README.zh-CN.md"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/globe.svg" alt="" width="20" height="16" align="absmiddle"> 简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/embed.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/embed.yml/badge.svg?branch=main" alt="Embedded SDKs"></a>
  <img src="https://img.shields.io/badge/Python-3.10%2B-315F85?logo=python&amp;logoColor=white" alt="Python 3.10+">
  <img src="https://img.shields.io/badge/Node-18%2B-276749?logo=nodedotjs&amp;logoColor=white" alt="Node 18+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-59636b" alt="MIT"></a>
</p>

[Install for Python](#python) · [Install for Node](#node-and-typescript) · [OpenSandbox example](examples/opensandbox/README.md)

## Two reviews, one slot

With Node.js 18+ run `node examples/coordination.mjs` in this checkout. No build, model key or background service is needed. Each request asks a reviewer a question called `review`. The lead releases the slot while it waits. The reviewer can run, and each answer returns to its own task.

```js
import { createTeam } from "agentkernel-scheduler/coordination";

const team = createTeam({
  concurrency: 1,
  agents: {
    lead: async ({ input, answers }) => answers.review === undefined
      ? { kind: "ask", to: "reviewer", questionId: "review", text: input }
      : { kind: "done", text: answers.review },
    reviewer: async ({ input }) => ({
      kind: "done",
      text: input.includes("test/") ? "tests included" : "request tests"
    })
  }
});

const a = await team.delegate({ to: "lead", input: "src/export.js" });
const b = await team.delegate({ to: "lead", input: "src/login.js test/login.js" });
console.log(await a.result(), "|", await b.result());
```

The result is `request tests | tests included`. Replace these two deterministic workers with your own functions. `createTeam` keeps state in memory. Use `plan` to integrate with an existing database and outbox.

[JS and TypeScript API](docs/api/README.md#coordinate-agents) · [SQLite recovery](examples/sqlite/README.md) · [Paseo plugin](integrations/paseo/README.md) · [Pi extension](adapters/pi/README.md) · [Architecture (中文)](docs/architecture/coordination/README.md)

## Schedule individual tools

**Python and Node.** Wrap the async tool call you already have. Both SDKs run inside your app with no runtime dependencies, Go installation, service or profile edits.

```python
from agentkernel_scheduler import Scheduler

queue = Scheduler(limit=2)

async def run_tool(session_id, sandbox, argv):
    return await queue.run(session_id, sandbox.commands.run, argv)
```

This uses your existing async sandbox client. Share the queue across sessions and give each session a stable ID. AgentKernel decides when to invoke the function. Your app owns the sandbox.

**Running separate CLI agents?** [Connect Codex, Claude Code and other clients once](#connect-cli-agents).

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" alt="" width="35" height="28" align="absmiddle">Quick start

One slot, two sessions. Build submits a compile and a full suite. Review arrives last. [**Open the queue lab**](https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&startScript=start&view=preview) and finish the first task to see Review take the next turn. You can also cancel a request or change capacity.

<p align="center">
  <a href="https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&amp;startScript=start&amp;view=preview"><img src="docs/assets/queue-lab.png" alt="Live queue lab. B1 starts after A1, before the earlier A2 and A3 requests." width="810"></a>
</p>

The lab uses the JavaScript scheduling core with manually controlled task durations. From a checkout you can also run `npm start`.

### Python

```sh
python -m pip install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/codex/v2-recovery.zip
```

<details>
<summary><strong>Run this example · no sandbox or API key required</strong></summary>

```python
import asyncio
from agentkernel_scheduler import Scheduler

async def main():
    queue = Scheduler(limit=1)
    started = []

    async def check(name):
        started.append(name)
        await asyncio.sleep(0)

    await asyncio.gather(
        queue.run("build", check, "compile"),
        queue.run("build", check, "full suite"),
        queue.run("review", check, "quick check"),
    )
    print(" -> ".join(started))

asyncio.run(main())
```

</details>

### Node and TypeScript

```sh
npm install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/codex/v2-recovery.tar.gz
```

<details>
<summary><strong>Run this example · save as example.mjs</strong></summary>

```javascript
import { Scheduler } from "agentkernel-scheduler";

const queue = new Scheduler(1);
const started = [];
const check = name => async () => { started.push(name); };

await Promise.all([
  queue.run("build", check("compile")),
  queue.run("build", check("full suite")),
  queue.run("review", check("quick check")),
]);
console.log(started.join(" -> "));
```

</details>

Both examples print `compile -> quick check -> full suite`.

**v2 preview** · [Two functions](docs/api/v2.md) · [Native Python](docs/api/python-coordination.md) · [SQLite recovery](docs/api/sqlite.md) · [Client support](docs/api/clients.md) · [Workbench](docs/api/workbench.md) · [Terminal](docs/api/terminal.md)

In-memory teams work on Node 18. The durable examples use Node 24, and interactive terminals require Linux. Both installation commands follow the same development branch. The three host trials cover selected responsibilities. Full scheduling takeover remains open.

| Goal | Working examples |
| --- | --- |
| Watch sessions take turns in your browser | [Python notebook](https://colab.research.google.com/github/xxwtiancai/AgentKernel/blob/main/examples/quickstart.ipynb) · [Queue lab](https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&startScript=start&view=preview) |
| Run real compilers and tests | [Python](examples/embed.py) · [Node.js](examples/embed.mjs) |
| Use an existing OpenSandbox | [Setup and verification](examples/opensandbox/README.md) · [Python](examples/opensandbox/python_demo.py) · [Node.js](examples/opensandbox/node_demo.mjs) |
| Set weights, cancel a wait or resize the queue | [SDK reference](docs/api/README.md) |

The SDK limits calls sharing one instance. It provides no cross-process coordination or security isolation. The CLI below coordinates separate processes on one machine.

## Connect CLI agents

Codex starts eight builds. You ask Claude Code for one quick test. **AgentKernel** can give that test the next opening, even when the builds arrived first. It adjusts concurrency as CPU and memory pressure change.

**1. Get the code**

Use a regular terminal on macOS or Linux with Go 1.24+ and Make. Automatic startup integration also needs Zsh or Bash.

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
```

Or [download the ZIP](https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/main.zip), extract it and enter `AgentKernel-main`.

<p align="center">
  <a href="#connect-cli-agents">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@b23760fc71c3be8835bbf465618c5b6409f5b327/docs/assets/queue.svg">
      <img src="docs/assets/queue.svg" width="100%" alt="AgentKernel. Codex builds, Claude Code tests and a third command waits for a free slot.">
    </picture>
  </a>
</p>

**Just exploring?** Run `make demo` with Python 3.9+ for the two-slot example above. `3/3 done` means the demo finished. Your settings stay unchanged.

**2. Connect installed agents**

```sh
make connect
```

This builds AgentKernel, detects the following commands on PATH and adds launcher lookup to `~/.zshrc` or `~/.bashrc`. Zsh also gets a scoped login guard in `~/.zprofile` when needed. Agent settings and original executables stay in place.

| Codex | Claude Code | Gemini CLI | OpenCode | GitHub Copilot | Cursor CLI |
| --- | --- | --- | --- | --- | --- |
| `codex` | `claude` | `gemini` | `opencode` | `copilot` | `cursor-agent` |

**3. Open new terminals and launch agents as usual.** Start `codex` in one and `claude` in another, or use any detected command. Each launch gets a session automatically. In this checkout, ask each agent to run `make -C examples check`. Look for **`AgentKernel active (local)`**.

[Connect just a few CLIs or another command](docs/guides/agents.md#connect-multiple-agents) · [Orca and IDE launchers](docs/guides/agents.md#orca-and-other-ides) · [Troubleshooting](docs/guides/agents.md#verify-the-route)

<details>
<summary>Other setups · private queue or native Codex and Claude Code integration</summary>

Choose one of these alternatives instead of running `make connect` for a fresh setup.

### Private queue

```sh
make build
./bin/ak auto install --no-hooks
./bin/ak agent --session review -- sh -c 'make -C examples check'
./bin/ak exec --session tests -- go test ./packages/cli/internal/replay
./bin/ak auto status --json
```

Look for **`AgentKernel active (local)`**. Replace `sh -c 'make -C examples check'` with your agent's launch command. `ak agent` only queues supported tools the agent finds on PATH. Use `ak exec` to schedule any single command. [Session keys, background jobs and cleanup](docs/guides/agents.md#private-queue)

### Automatic setup

Run this from the AgentKernel directory. It builds the client, updates your shell or Codex settings and adds a Claude Code startup hook. [View changes](docs/guides/agents.md#settings-and-rollback).

```sh
make auto-install
```

**Check automatic setup inside your agent**

Restart Codex or Claude Code, open the **AgentKernel** folder and send this message in a new session.

```text
Run make -C examples check and show the output.
```

**`AgentKernel active (local)`** means this Make command entered the queue. Repeat in each client you use. Check the installer’s `Tools` list for your other tools.

<details>
<summary>Why does the check say “inactive”?</summary>

A normal terminal skips the queue. Check in a new agent session, with `AK_AUTO=0` unset. From the checkout use `./bin/ak auto status` to find `make` under `Tools`. Rerun setup after adding tools and restart the client. [Troubleshooting](docs/guides/agents.md#verify-the-route)

</details>

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/terminal.svg" alt="" width="35" height="28" align="absmiddle">Codex and Claude Code

**Inside a connected agent, use your usual commands.** Builds and tests keep their sandbox. No `ak run` prefix or background server is required.

| Ask the agent to run | What happens |
| --- | --- |
| `npm test`, `pytest`, `make build` | Wait for an open slot |
| `git status`, `npm install` | Run directly |
| `AK_AUTO=0 npm test` | Skip the queue once |

Fresh installs allow up to three commands on 4+ CPUs and two on smaller hosts. Upgrades keep your ceiling. Eligible Go and Cargo commands also get worker limits. [Supported tools](docs/guides/agents.md#coverage) · [Change the limit](docs/guides/agents.md#manage-the-queue)

**Uninstall** · Let jobs finish, run `make auto-uninstall` in the AgentKernel directory, then restart your clients.

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" alt="" width="35" height="28" align="absmiddle">Benchmarks

These measurements cover the cross-process CLI. The embedded SDKs have not been benchmarked against these tools.

[Compare explicit commands with Hostslot, Ripsaw and direct execution](docs/benchmarks/scheduler-comparison.md) · [Experiment code](benchmarks/local_schedulers.py)

**What if another session asks for a test during a build?** Eight incremental build and test jobs started together. A second session requested a short test 80 ms later. These are its median completion times across 18 paired blocks per OS.

| Runner | Direct | Previous two-slot client | New default |
| --- | ---: | ---: | ---: |
| Linux · 4 CPUs | 616 ms | 2,052 ms | **447 ms** |
| macOS · 3 CPUs | 1,456 ms | 4,540 ms | **640 ms** |

Against the previous client, Linux batch time fell 5.11% and peak RSS rose 27.20%. The macOS batch time change was inconclusive. Compared with direct execution, both batches took longer, with lower foreground delay and sampled memory. These are Go processes on hosted runners with simulated agent identities.

[All three workloads, CPU, memory and 95% intervals](docs/benchmarks/auto-performance.md) · [GitHub Actions](https://github.com/xxwtiancai/AgentKernel/actions/runs/52434705436)

<details>
<summary><strong>Earlier two-slot benchmark · 2026-12-27</strong></summary>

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

[Full results](docs/progress.md) · [Method](benchmarks/README.md#local-agent-handoff) · [CI run](https://github.com/xxwtiancai/AgentKernel/actions/runs/52129652384)

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" alt="" width="35" height="28" align="absmiddle"> Optional pool

Need to share a build directory or give a short check priority? The [optional pool](docs/guides/usage.md) adds named locks, per-session accounting and interactive turns.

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

[Two-terminal guide](docs/guides/usage.md) · [Launchers](examples/launchers.md) · [Pool settings](docs/operations.md) · [Cargo and Playwright](docs/adapters.md)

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

[Full report](docs/benchmarks/performance.md) · [Raw observations](benchmarks/results) · [Reproduce](benchmarks/compare.md)

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/flag.svg" alt="" width="35" height="28" align="absmiddle">Project status

**Development preview** · macOS and Linux · [Progress](docs/progress.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-1.24%2B-087e91?logo=go&amp;logoColor=white" alt="Go 1.24+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-dd5125" alt="MIT"></a>
</p>

<sub>This scheduler is independent of <a href="https://github.com/thrashr888/agentkernel">thrashr888/agentkernel</a>.</sub>
