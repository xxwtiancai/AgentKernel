# Interactive terminal panes

Use `openTerminal` from `agentkernel-scheduler/terminal` on Linux with Node 24, the built-in SQLite module, and util-linux `/usr/bin/script`. It runs a host-selected Node program in a pseudo-terminal. The viewer can send only the choices approved by the host.

## Try a checkout

In an application with the SDK archive installed, run the bundled example.

```sh
node node_modules/agentkernel-scheduler/examples/terminal/checkout.mjs tea coffee tea
```

The worker checks that both streams use a PTY. It totals each line and publishes `{"items":3,"cents":590}` on checkout. The example removes its private temporary database when it exits. Keep a private database in a host that needs the archive after restart.

## Attach a viewer

1. Give the terminal supervisor an idle SQLite connection with a rollback journal. The supervisor owns the connection until the worker exits.
2. Use the team's task, attempt, session, and grant. Give each pane instance a unique ID. Increment the process generation on reuse.
3. Resolve the current actor, workspace, process, connection, input lease, and screen version from the host's authenticated state. Keep the worker path, startup input, and permitted choices in the host.
4. Call `start()` once. Wait for the worker's ready event before attaching. Read the current snapshot after a disconnect.

```js
import { openTerminal } from "agentkernel-scheduler/terminal";

const terminal = openTerminal(db, {
  terminal: authorizedAttempt,
  worker: "/opt/shop/worker.mjs",
  cwd: "/srv/shop/register-7",
  input: { prices: { tea: 150, coffee: 290 } },
  choices: ["tea", "coffee", "checkout"],
}, currentAccess);
const finished = terminal.start();
```

The worker receives the initial [process request](process.md) and further lines with the same binding. Each additional input contains a stable ID, sequence number, and permitted choice. For example, after observing readiness, send an item and release the view.

```js
const view = terminal.attach();
const cursor = view.history().cursor;
view.send({ id: "line-a", sequence: 1, choice: "tea" });
view.detach();

const next = terminal.attach();
const updates = next.history(cursor);
next.send({ id: "line-b", sequence: 2, choice: "checkout" });
const receipt = await finished;
await terminal.release();
const archive = terminal.history();
```

## Access and recovery

`currentAccess()` must return `authorized: true`, the exact `terminal` address, the `actor` and `connection` IDs, positive integer `lease` and `sizeVersion`, and a list of `permissions`. Grant `read`, `start`, `input`, and `release` separately. Increase the lease when another connection or actor takes over. A changed lease or screen version invalidates previous views. The host manages screen dimensions. This adapter validates version changes and retains structured frames. It does not emulate a raw terminal screen.

The first input sequence is 1. A gap fails without a write. Retrying an identical input returns `duplicate`. A reused ID with a different choice or position conflicts. A failed final authorization check leaves the sequence free for the original request after authorization returns. A successful local submission returns `queued`.

Inspect `history().input` independently of the retained output window.

| Field | What the position proves |
| --- | --- |
| `reservedThrough` | SQLite reserved the stream positions through this number. |
| `submittedThrough` | The transport took each of these frames or the worker confirmed receipt. |
| `acknowledgedThrough` | The worker reported every corresponding input ID and sequence. |

A worker can acknowledge an input with a bound progress frame whose value contains `{received: sequence, id}`. The receipt confirms input only. Verify the business result separately. A mismatched ID leaves the operation uncertain. The positions survive truncation of the visible history.

A submission error after reservation blocks both a replay and the next input with `uncertain`. A matching worker receipt can repair the submission record. After supervisor loss, reconcile the original attempt externally. Never send the same command with a new ID on that evidence alone.

Only a bound final result and exit code zero produce a result entry. A terminal echo provides no business receipt. `detach()` leaves the worker alive. `release()` closes the supervisor's transport and interrupts an active launcher. An unconfirmed process remains occupied. The host must establish an independent stop before recycling its resources.

Each workspace admits up to 32 reserved panes. Hosts can choose a smaller uniform `capacity`. Confirmed exits free slots. A pane accepts up to 4,096 input positions. Each encoded PTY line must fit in 4,095 bytes. `retain` controls the history window, with a default of 1,024 and a maximum of 4,096 entries. A stale cursor or a cursor before the retained range requires a fresh authorized snapshot. Never treat a truncated window as a complete screen.

A viewer can reattach through the same live supervisor. After a host restart, reopen the exact address and read `history()` for retained frames and any exit receipt. A missing receipt leaves the outcome unresolved. Reopening never recreates the process. The host must protect the database, isolate the worker and network, and verify the executable. The adapter provides no file or network sandbox.
