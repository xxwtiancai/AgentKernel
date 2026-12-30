# Embed AgentKernel

[中文](README.zh-CN.md) · [Try the notebook](https://colab.research.google.com/github/xxwtiancai/AgentKernel/blob/main/examples/quickstart.ipynb) · [Queue lab](https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&startScript=start&view=preview) · [OpenSandbox](../../examples/opensandbox/README.md)

**One scheduler per agent host.** Put it at the point where your application invokes an already approved tool. Use the same session key for work from one conversation. Unrelated agents must have different keys. If you construct a fresh scheduler for each request they cannot coordinate.

## Install from source

Use Python 3.10+ or Node 18+ with ES modules. Both packages have zero runtime dependencies. No PyPI or npm registry release is implied. Replace the branch reference with a reviewed commit hash for a reproducible build.

```sh
python -m pip install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/codex/v2-recovery.zip
```

```sh
npm install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/codex/v2-recovery.tar.gz
```

**v2 preview** · [Two functions](v2.md) · [Native Python](python-coordination.md) · [SQLite recovery](sqlite.md) · [Client support](clients.md) · [Workbench](workbench.md) · [Terminal](terminal.md)

In-memory teams work on Node 18. The durable examples use Node 24, and interactive terminals require Linux. Both installation commands follow the same development branch. The three host trials cover selected responsibilities. Full scheduling takeover remains open.

## Coordinate agents

From a checkout of this revision run `node examples/coordination.mjs` with Node 18+. To use the feature in another app, install the tarball from this revision's **Embedded SDKs → sdk-packages** artifact, or run `npm install /path/to/AgentKernel` from that app. Use a revision containing the coordination subpath. The original `Scheduler` is still at the root.

### A team in one process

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

Both requests ask a question named `review`. Each worker returns its slot when it asks. Answers are local to the attempt. Expected output is `request tests | tests included`.

| Operation | Contract |
| --- | --- |
| `await team.delegate({to, input, after})` | Returns a task handle. Optional `after` holds prerequisite task IDs. |
| `await handle.result({signal})` | Wait outside the worker. Aborting a wait leaves the task running. A rejection carries `taskId` and `code`. |
| `await handle.cancel()` | Requests cancellation. The signal is cooperative. Running workers keep their slots until they exit. |
| `team.status(id)` | Reads the task state without consuming messages. |
| `await team.send({to, text})` | Attach a note to the recipient's next turn without waking it. |
| `team.inbox()`, `await team.reply(id, text)` | Questions to `@caller` include the asking task and attempt, and `rootTaskId` for the original delegate. |

Return `{kind: "done", text}` only when you have the result. For nested work, return `{kind: "join", children: {build: {to: "builder", input: "..."}}}`. The next turn of the same attempt sees `answers.build`. Check for `undefined` before starting work on re-entry. Never wait on the team's child handle inside a worker that still holds its slot. A worker function can be called concurrently for distinct tasks. Set `maxDepth` to limit nested workers (default 32, root depth 0). Questions to `@caller` do not create workers. Keep teams scoped to a batch. State is held in memory until the team is discarded.

### Embed in an existing platform

`plan` returns a new snapshot, new actions and reasons with no I/O. The following preview prints `start A` without invoking any agent.

```js
import { initialSnapshot, plan } from "agentkernel-scheduler/coordination";

const state = initialSnapshot("workspace");
const context = {
  admission: "kernel", capacity: 1, nowMs: 0, eligible: [],
  targets: { review: {
    state: "idle", caps: { routes: ["queue"], lookup: true, dedup: false, cancel: true }
  } }
};
const job = plan(state, {
  schema: 1, scope: state.scope, actor: "lead", id: "request-1",
  fact: { kind: "submit", task: "A", lane: "lead", to: "review", input: "patch/42", after: [] }
}, context);
const batch = plan(job.next, {
  schema: 1, scope: state.scope, actor: "@host", id: "tick-1", fact: { kind: "tick" }
}, { ...context, eligible: ["A"] });
console.log(batch.actions[0].intent.kind, batch.actions[0].intent.task);
```

Use authenticated events and opaque references. Deduplicate by scope, actor and event ID. Compare `expectedRevision` and save the next state, grants, receipts and pending actions in one host transaction. Re-evaluate eligibility before each start. Claim and authorize actions after commit. With `admission: "host"` only an explicit `admit` starts work. A provider receipt, a task report and evidence of slot release are separate. Submit `unknown` evidence after an ambiguous send and check the original action before considering retries.

[Types](../../packages/agentkernel/coordination.d.ts) · [SQLite and crash recovery](../../examples/sqlite/README.md) · [Paseo server plugin](../../integrations/paseo/README.md) · [Pi extension](../../adapters/pi/README.md) · [Host integration specification (中文)](../architecture/coordination/integration.md)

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
- Share an instance on one event loop. In Python, call `resize` on its owning loop. Separate workers and processes have separate budgets. Use the [CLI](../guides/agents.md) for local cross-process scheduling. The SDK does not inspect CPU or memory, enforce OS quotas or run untrusted code in isolation.
- Queue only work your application has authorized. The caller owns identity, credentials, permissions, sandbox lifetime and retry policy.

[Python example](../../examples/embed.py) · [Node example](../../examples/embed.mjs) · [Test suite](../../tests/sdk)
