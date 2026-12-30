# Process and terminal sessions

Use `createProcessSession` from `agentkernel-scheduler/process` with [`session` and `createTeam`](v2.md). Each new permit gets a fresh worker. The host chooses the executable, arguments, working directory, and environment. Task input travels only through standard input.

```js
import { createProcessSession } from "agentkernel-scheduler/process";
import { createTeam, session } from "agentkernel-scheduler/v2";

const client = createProcessSession({
  id: "invoice-worker",
  command: process.execPath,
  args: ["/opt/app/invoice.mjs"],
  cwd: "/opt/app/work",
  env: { LANG: "C.UTF-8" },
  transport: "pipe",
});
const team = createTeam({ agents: { invoice: session(client) } });
const task = await team.delegate({
  to: "invoice", key: "invoice-23", input: { quantity: 3, cents: 125 },
});
const total = await task.result();
team.close();
await client.close();
```

## Worker contract

The worker reads one UTF-8 JSON line. The `binding` contains `requestId`, `scope`, `sessionId`, `rootTaskId`, `taskId`, `attemptId`, and `grant`. Keep that entire object in every response. Write one line per frame. A minimal `invoice.mjs` can compute a result like this.

```js
import { createInterface } from "node:readline";

const lines = createInterface({ input: process.stdin, terminal: false });
for await (const line of lines) {
  const { binding, input } = JSON.parse(line);
  const value = input.quantity * input.cents;
  process.stdout.write(JSON.stringify({ binding, kind: "result", value }) + "\n");
  break;
}
```

| Frame | Effect |
| --- | --- |
| `progress` | Publishes the JSON value through the task's progress iterator. |
| `result` | Requires exit code 0. The value is the business result. |
| `failed` | Requires exit code 1 and an explicit failure value. Authorize retries only for repeatable operations. |

A terminal echo, a mismatched binding, a missing result, extra frames after a result, and inconsistent exit evidence all leave the outcome uncertain. Use `team.inspect(task.id)` to locate the original grant. Check `client.inspect(grant)` for the observed process ID, exit code, signal, and status. Reconcile an unknown outcome only after independent verification.

## Transport and limits

The default `pipe` transport runs the executable directly. Linux `terminal` uses the installed util-linux `/usr/bin/script` to allocate a fresh pseudo-terminal. The launcher receives only fixed variable names. Executable arguments are passed as literal values. Terminal echo is disabled. A terminal combines both output streams, so its worker must reserve both for protocol frames. The recorded PID in terminal mode belongs to the launcher.

Both modes require an absolute executable path and working directory. Only `LANG`, `LC_ALL`, `TZ`, and `TERM` can be supplied as environment fields. The child does not inherit the host's environment. Use a trusted worker and a host-owned working directory. The adapter provides no filesystem or network sandbox.

The pipe request limit is 1 MiB. The terminal accepts 4,095 bytes including the line ending. The default `maxOutputBytes` is 65,536 bytes across both streams. The default `timeoutMs` is 60,000. Exceeding either limit stops the observed process and leaves the result unknown.

## Cancellation and replay

Task cancellation sends SIGTERM followed by SIGKILL after `graceMs`, which defaults to 1,000 ms. A direct child's observed exit can confirm its stop. A launcher exit alone cannot establish a terminal worker's stop. Unresolved terminal stops require host reconciliation. This adapter controls only the direct process. Use a separate supervisor when a worker can leave descendants behind.

The session keeps permit receipts and result promises in memory. Reusing an identical permit and input returns the same operation. A changed binding or input is refused. Closing the session interrupts active processes and prevents new launches. Create a new session after closing it. To recover across a host restart, keep the original task and receipt identity in durable host storage.
