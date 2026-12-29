# Embed AgentKernel

[中文](README.zh-CN.md) · [Try the notebook](https://colab.research.google.com/github/xxwtiancai/AgentKernel/blob/main/examples/quickstart.ipynb) · [Queue lab](https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&startScript=start&view=preview) · [OpenSandbox](../examples/opensandbox/README.md)

**One scheduler per agent host.** Put it at the point where your application invokes an already approved tool. Use the same session key for work from one conversation. Unrelated agents must have different keys. If you construct a fresh scheduler for each request they cannot coordinate.

## Install from source

Use Python 3.10+ or Node 18+ with ES modules. Both packages have zero runtime dependencies. These commands install the development version from GitHub. No PyPI or npm registry release is implied. Replace `refs/heads/main` with a reviewed commit hash for a reproducible build.

```sh
python -m pip install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/main.zip
```

```sh
npm install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/main.tar.gz
```

## Python

```python
from agentkernel_scheduler import Scheduler

queue = Scheduler(limit=4)

async def run_tool(session, sandbox, argv):
    return await queue.run(session, sandbox.commands.run, argv)

async def run_build(session, sandbox, argv):
    async with queue.slot(session, weight=2):
        return await sandbox.commands.run(argv)
```

Pass an async function and its arguments, without calling the function up front. `run` forwards additional arguments and keyword arguments to it. The keyword `weight` is reserved. Use `slot` when you need to pass a tool its own `weight` argument, stream until completion or manage a resource over several awaits. Enter and exit a slot in the same task. Use `asyncio.wait_for` around the entire scheduled call for a deadline.

## JavaScript and TypeScript

```js
import { Scheduler } from "agentkernel-scheduler";

const queue = new Scheduler(4);

export function runTool(session, sandbox, argv) {
  return queue.run(session, () => sandbox.commands.run(argv));
}

export function runBuild(session, task, signal) {
  return queue.run(session, task, { weight: 2, signal });
}
```

Pass a function, never an existing promise. A fulfilled call returns the original value. A rejection keeps the original error. An `AbortSignal` removes waiting work. Once admitted, the callback receives the signal and retains its slot until it settles. The package supplies TypeScript declarations.

## Scheduling contract

| Operation | Behavior |
| --- | --- |
| `Scheduler(2)` | Total capacity of two. Omitting the argument also gives two. |
| `run` | A weight of one by default. Weights and limits must be positive integers. A request larger than the current limit fails immediately. |
| `resize(n)` | Apply a new limit now. Active calls finish normally. Shrinking below a waiting job's weight fails so the job cannot be stranded. |
| `status()` | Snapshot of `limit`, `used`, `running` and `waiting`. The first two count capacity units. The latter two count calls. |

- The scheduler starts callbacks in submission order within a session. At a handoff, another waiting session takes precedence over another turn for the last session. A single session can fill idle capacity. A heavy head request reserves its turn until it fits, so some capacity may sit idle.
- Cancellation before admission skips the callback. A callback that owns a process, stream or remote job must wait for completion or clean it up before it returns. A remote handle returned immediately ends the local lease. The scheduler never retries, kills a sandbox or changes permissions.
- Do not await another submission on the same scheduler from inside an active call. Python and Node reject nested submissions in that context to avoid deadlocks. Keep the boundary at the outermost tool call.
- Share an instance on one event loop. In Python, call `resize` on its owning loop. Separate workers and processes have separate budgets. Use the [CLI](../docs/agents.md) for local cross-process scheduling. The SDK does not inspect CPU or memory, enforce OS quotas or run untrusted code in isolation.
- Queue only work your application has authorized. The caller owns identity, credentials, permissions, sandbox lifetime and retry policy.

[Python example](../examples/embed.py) · [Node example](../examples/embed.mjs) · [Test suite](tests/)
