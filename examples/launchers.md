# Connecting a coding agent

For Codex or Claude Code, try [automatic build and test routing](../docs/guides/agents.md)
before writing a custom launcher.

New to the queue? Follow the [two-terminal walkthrough](../docs/guides/usage.md)
or [中文实操指南](../docs/guides/usage.zh-CN.md) before changing a launcher.

Start with an ordinary foreground tool call that has already been approved.
Keep approval, sandbox selection, cwd and command construction in the
original launcher. AgentKernel only needs an argument vector, stable group
keys and any resource declarations the project has authorized.

## Share the local queue

Use `ak auto install --no-hooks` once to prepare a private queue. Existing
automatic installations can use the same commands without reinstalling.
Give each independent agent process a stable session key and preserve its
environment and PATH for tools. For example, from a source checkout, try

```sh
./bin/ak agent --session reviewer -- sh -c 'make -C examples check'
```

Replace the shell and its arguments with the actual agent command in
your launcher. For a client that constructs its own PATH, integrate at
the point where it dispatches approved tools. Pass an argument vector
directly and propagate the tool's exit code.

```python
import subprocess


def run_approved(ak, session, argv, cwd):
    return subprocess.run([ak, "exec", "--session", session, "--", *argv], cwd=cwd).returncode
```

Use a trusted absolute path for `ak`. Keep the agent's existing sandbox
and make the approval decision before invoking the wrapper. A long-lived
agent or server launched with `exec` would occupy a slot until it exits.
Use `agent` for the launcher itself. See [setup and teardown](../docs/guides/agents.md#private-queue).

The remaining examples use the optional Ripsaw pool.

## Preflight

1. From each launcher, run `ak doctor --json`. Compare the pool IDs. When
   active, also compare the PID, start time and build. A permission failure
   or separate pool means shared admission has not been established.
2. Confirm both callers and the server have the same effective privileges.
   Never use pool access to route around agent restrictions. If the
   boundary cannot be established, use the original approved execution
   path. If coordination is mandatory, report the problem and do not run.
3. Choose a stable project identifier. Allocate a root key when the
   session starts. Children copy it. Generating a new key on every tool
   call defeats grouping. A cwd or agent product name alone cannot
   distinguish two concurrent sessions.

## Shell launcher

Use a function local to a trusted terminal or bootstrap script. Keep the
original vector in `"$@"`. These examples assume the second step above is
already satisfied.

```sh
export AK_PROJECT=example-app
export AK_SESSION=terminal-a

run_project_task() {
  ak run --trust-pool -- "$@"
}

run_project_task cargo check
run_project_task ./node_modules/.bin/playwright test --workers=2
```

Use `terminal-b` for an unrelated session. To compare session grouping in a
single project, add `--group-by session` to every participating top-level
call. Leave that option out for nested invocations and named locks.

## Require the optimized transport for short checks

Start `ak serve --ak-interactive=true` once in a trusted terminal on an
idle endpoint. Check `ak status --json` from both launchers. Look for
`pool_version` equal to `akpool-v1` and `ak_interactive` equal to true.
A launcher that wants a short approved check to fail if this route is
unavailable can use the following function.

```sh
run_review_check() {
  ak run --trust-pool --transport=attached --group-by session --interactive -- "$@"
}

run_review_check git diff --check
```

Use the stable project and session variables from the preceding example.
Keep long builds on the ordinary path. A named lock or a new Cargo
jobserver requires the helper and is incompatible with a forced attachment.
The preference never interrupts a running task. See the
[operator controls](../docs/operations.md) for switching back to stock.

## Programmatic launcher

The following Python snippet forwards the child streams and uses a
dedicated ID file. It starts one approved task and never retries it. An
actual integration should store the correlation ID in its own task model.

```python
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory


def run_approved(command, project, root):
    with TemporaryDirectory() as tmp:
        receipt = Path(tmp) / "request"
        result = run(
            ["ak", "run", "--trust-pool", "--project", project,
             "--session", root, "--id-file", str(receipt), "--", *command],
            check=False,
        )
        request_id = receipt.read_text().strip() if receipt.exists() else None
        return request_id, result.returncode


request_id, code = run_approved(["cargo", "check", "--offline"], "app", "terminal-a")
```

For online cancellation while the command is running, use your launcher's
existing asynchronous process handle and read the ID once its newline
appears. Run `ak why --json ID` before attempting `ak cancel ID`. A missing
receipt immediately after launch can mean the request has not arrived.
Repeat the lookup if necessary. Never repeat an uncertain command.

## What to leave alone

- Do not replace system tools on PATH or interpret arbitrary shell text.
- Do not set a different `RIPSAW_HOME` in every session.
- Avoid wrapping trivial reads. Use native tool options for parallelism
  when the tool already controls the whole workload.
- Do not request a second grant inside a managed task. Inherited calls
  execute directly and retain the parent's authorization.
- Do not use this path for interactive terminal job control, long-lived
  daemons, detached builders or processes expected to escape the group.

See [operations](../docs/operations.md) for failures and rollback.
