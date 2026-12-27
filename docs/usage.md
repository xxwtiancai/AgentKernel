# Try AgentKernel in two terminals

[简体中文](usage.zh-CN.md) · [Project home](../README.md) · [Command reference](operations.md)

**Using Codex or Claude Code?** After `make setup`, follow the
[one-time setup](agents.md) to queue supported builds and tests automatically.
This walkthrough covers the optional shared pool and explicit requests.

One agent runs the tests while another reviews your changes. Each tool picks
its own level of parallelism. Together they can saturate a laptop. AgentKernel
gives both sessions a shared place to queue work. Each command sends its
output and exit code back to the terminal that submitted it.

**Start with one command.** Replace `go test ./...` with
`ak run --trust-pool --session tests --group-by session -- go test ./...`.
The options before `--` control scheduling. Everything after it is your
original command. Try this in a private pool before bringing it into a project.

> [!IMPORTANT]
> The pool starts processes on your behalf. Only use `--trust-pool` when
> every client and the pool have equivalent filesystem, network, approval
> and sandbox permissions. Check these even if the Unix user is the same.
> Keep restricted agents on their approved execution path.
> [Trust boundary](../SECURITY.md#trust-boundary)

## 1. Build and watch a command wait

Use macOS or Linux with Go 1.24+, Python 3.9+, Git and Make. On macOS,
install the Xcode Command Line Tools. The first build downloads dependencies.
If you already cloned the repository, start at `make setup` in its root.

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
make setup
./examples/lock-demo
```

`make setup` puts the `ak` client, stock `ripsaw` and optimized `ak-pool`
in `bin/`. It leaves your shell profile untouched. The demo runs a real
writer and reader and prints the following lines.

```text
build   acquired  target
check   waiting   target
build   released  target
check   acquired  target
check   output    ready
```

The second line shows the reader waiting. The writer releases the lock on
the third line, and the reader gets the completed file. The demo shuts down
its own pool. Next, start one that can accept your commands.

## 2. Connect two terminals to one pool

**Terminal A** · Stay in the root of the trusted AgentKernel checkout.
Create a private directory so the exercise leaves existing services alone.

```sh
export PATH="$PWD/bin:$PATH"
export RIPSAW_HOME="$(mktemp -d /tmp/ak-guide.XXXXXX)"
echo "export RIPSAW_HOME=$RIPSAW_HOME"
ak serve --ak-interactive=true
```

Copy the entire `export RIPSAW_HOME=...` line it prints. Leave the window
open. The server runs in the foreground, so the shell prompt won't return yet.

**Terminal B** · Open the same AgentKernel checkout. Paste the line you
copied, then run the following commands. Running `mktemp` again in B would
give you two independent pools.

```sh
export PATH="$PWD/bin:$PATH"
ak doctor --json
```

Check that `pool.running` and `pool.ak_interactive` are true and that
`pool.pool_version` is `akpool-v1`. When adding another terminal, compare
`pool_id`, `pid` and `pool_started_ms` in the `pool` object. The `ready`
field only checks the installation and environment.

## 3. Run a test suite alongside a short check

In terminal B, stay in the AgentKernel checkout. The background process
stands in for your test agent so you can submit a review from the same window.

```sh
ak run --trust-pool --session tests --group-by session -- go test -count=1 ./... </dev/null &
tests_pid=$!
ak run --trust-pool --session review --group-by session --interactive -- git status --short --branch
wait "$tests_pid"
```

Expect the current Git branch and Go test results. Either can appear first.
If there is capacity, both jobs can run at once. Use the lock demo in step 1
to see a guaranteed wait.

- `tests` and `review` identify two root sessions. Reuse a root's name for
  its children. The default grouping is by project. Add `--group-by session`
  to account for each session's CPU use within the project.
- Reserve `--interactive` for short checks you are waiting for. This
  preference never interrupts a running command. If both classes keep
  waiting, ordinary work gets a turn after one preference.
- Preview a command with the line below. `managed: true` means the plan
  uses the pool. For Git, `unknown` or `unsupported_command` means the
  arguments are preserved. Only Cargo and Playwright have special handling
  for concurrency options.

```sh
ak run --dry-run --session review --group-by session -- git diff --check
```

## 4. Use your project or agent launcher

Terminal B now has the absolute location of the client on its `PATH`.
Use `cd` to enter your own Git repository. This function keeps the argument
list intact and applies only to this shell.

```sh
export AK_SESSION=review
run_agent_task() {
  ak run --trust-pool --group-by session -- "$@"
}
run_agent_task git status --short --branch
```

Replace the last line with a command your project already uses, such as
`run_agent_task npm test` or `run_agent_task cargo check`. Give the next
independent session a different `AK_SESSION`. For separate worktrees of
the same project, choose a common key such as `export AK_PROJECT=web-app`
in both sessions.

**Connecting an agent** · If you control the launcher, wrap the approved
argument list after the agent has selected the working directory and
completed its permission checks. Supply the absolute client path as `ak`,
inherit `RIPSAW_HOME` and allocate `session_id` once per root. Pass that
same ID to its children.

```python
import subprocess

def run_approved(ak, argv, cwd, session_id):
    return subprocess.run(
        [ak, "run", "--trust-pool", "--session", session_id,
         "--group-by", "session", "--", *argv],
        cwd=cwd, check=False,
    ).returncode
```

If you only control the agent's project instructions, ask it to run specific
tests through the full `ak run` command and verify the command it actually
ran. With auto mode off, a plain `npm test` bypasses the queue. Leave terminal job control,
long-running development servers and already managed child processes alone.
[More launcher examples](../examples/launchers.md)

## 5. Protect a shared build output

Suppose one job generates a site while another checks its files. Use the
same `--lock web-dist` on both commands. Try it in a temporary directory in
terminal B so no project files change.

```sh
work="$(mktemp -d /tmp/ak-output.XXXXXX)"
cd "$work"
ak run --trust-pool --lock web-dist -- sh -c 'echo building && sleep 15 && echo ready > result.txt' </dev/null &
writer=$!
```

After `building` appears, paste the next block within 15 seconds. The
`--id-file` option saves the full request ID in a new file.

```sh
ak run --trust-pool --lock web-dist --id-file "$work/read.id" -- cat result.txt </dev/null &
reader=$!
sleep 1
ak status
wait "$writer"
wait "$reader"
ak why "$(cat "$work/read.id")"
```

While the writer holds the lock, the reader can show `waiting` and
`label limit`. An immediate status check can also miss a new request.
Look for `ready` and then a receipt showing `succeeded` and `Exit 0`.
If the receipt hasn't been written yet, repeat the `ak why` lookup.

Lock names span projects in one pool. A lock prevents overlap. It cannot
guarantee which job goes first or that the build succeeds. Use a sequence
such as `build && check` when the check depends on a successful build.
A lock is incompatible with `--group-by session` and `--interactive`.

## 6. Diagnose waits and finish the exercise

| Symptom | What to check |
| --- | --- |
| A job is missing from `ak status` | It may have finished. Compare pool identities and pass the full `ak_…` request ID to `ak why`. |
| A job stays in `waiting` | Use `ak why` to distinguish a lock, CPU pressure or a slot limit. Only use `ak cancel` with a full ID after confirming it belongs to your request. |
| `--interactive` fails | Check for a stock server or an optimized pool started without `--ak-interactive=true`. |
| A client disconnected with no result | Inspect the process and its output files before retrying. Never automatically repeat a command based on a missing receipt. |

In terminal B, confirm that `runs` is empty, `other_runs` is zero and all
other clients have stopped submitting work.

```sh
ak status --json
```

Stop only the pool you started for this exercise. Terminal A will return
to its prompt.

```sh
ripsaw stop
```

Close the practice terminals to discard their environment settings.
The temporary directories remain in `/tmp` for inspection. For daily use,
leave `RIPSAW_HOME` unset across clients to share the user's default pool.
Read [operations and recovery](operations.md) before switching a running server.
