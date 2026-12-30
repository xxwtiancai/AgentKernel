# Share a local queue across coding agents

[简体中文](agents.zh-CN.md) · [Project home](../../README.md) · [Manual submission and locks](usage.md)

When one agent builds while another runs tests, each tool can independently
try to use all your CPU time. With automatic setup you can keep asking for
`npm test`. Matching commands wait for a slot and then run in their original
working directory and sandbox.

## Connect multiple agents

In a trusted checkout, run `make connect` once. It builds the CLI and looks for
`codex`, `claude`, `gemini`, `opencode`, `copilot` and `cursor-agent` on PATH.
It only connects programs it finds. Open **new terminals**, launch the agents
by their original names and ask them to run `make -C examples check` in this
checkout. Their supported jobs share the queue across repositories. Direct
commands like `make` in an ordinary terminal stay outside the queue.

To preview discovery or connect a smaller set, use these steps instead.

```sh
make build
./bin/ak connect --dry-run
./bin/ak connect codex claude
./bin/ak auto status --json
```

- An explicit list requires every named program to exist. Add another CLI
  with `./bin/ak connect my-agent`. Use its executable name, without arguments.
  Reconnect after moving a binary. Unrelated connections and the existing
  slot ceiling are preserved.
- Each launch gets a fresh session. A persistent agent hosting several
  chats may share that session across them. Subprocesses need access to
  the private installation, PATH and inherited environment.
- The launcher directory is added to `~/.bashrc` or `~/.zshrc`. Zsh also
  gets a scoped guard in `~/.zprofile` unless native integration already
  manages it. Non-interactive Bash in the launched agent uses a private
  `BASH_ENV` if one was not already set. There are no changes to agent
  binaries, approval settings or vendor configuration in this setup.
- Check `command -v codex` in a fresh shell. Expect a path ending in
  `agentkernel/auto/launchers/codex`. An alias, function or Bash login shell
  that skips `~/.bashrc` can take another route. In those cases use the
  printed absolute launcher path. Tool lookup also depends on the client.
- Run `./bin/ak disconnect gemini` to remove one connected CLI or
  `./bin/ak disconnect` for all launchers. Both keep the local queue.
  `make auto-uninstall` removes the entire integration. Restart old shells
  after removal. A modified launcher or ambiguous profile stops the update.

## Orca and other IDEs

For an IDE that accepts custom agent commands, use private launchers with
no shell startup edits. On an existing connection, use the paths already
listed by status or disconnect before switching shell modes.

```sh
make build
./bin/ak connect --no-hooks
./bin/ak auto status --json
```

In [Orca Settings → Agents](https://orca.dev/docs/settings), set the
**Command** for each client to its absolute path under `launchers` in
the JSON result. Preserve its arguments, environment and permission mode.
For remote workspaces, configure the host that actually runs the tools.
Restart the client and verify a real build. An IDE with a built-in tool
runner may bypass the selected CLI. Restore the original Command field
before uninstalling. AgentKernel never edits Orca's settings.

## Private queue

Choose this setup for an agent launcher, task runner or CI-style script
that should leave your profiles and agent settings alone. Use it from a
trusted checkout. The automatic setup below is a separate option.

```sh
make build
./bin/ak auto install --no-hooks
./bin/ak agent --session review -- sh -c 'make -C examples check'
./bin/ak exec --session tests -- go test ./packages/cli/internal/replay
./bin/ak auto status --json
```

- `ak agent --session review -- your-agent` replaces itself with the launcher.
  Matchable builds and tests queue when the launcher passes its PATH and
  environment through. A login shell, absolute tool paths, a filtered
  environment or a remote machine can bypass that route. Use a trace to check.
  An idle launcher holds no slot.
- `ak exec --session review -- python3 custom_check.py` admits the exact
  foreground command. Use this for tools outside the automatic list. Both
  routes work with an existing automatic install. Keep the approval decision,
  sandbox, current directory and argument vector under the caller's control.
- `ak agent` automatically creates a new key. To group multiple launches,
  specify a stable key via `--session` or `AK_SESSION`.
  Reuse it across tasks. Without either, `exec` uses a detected agent ID
  or a common manual account. Nested scheduled calls inherit their parent.
- Add `--background` before `--` for nonurgent work. After launch the wrapper
  requests a nice value of at least 8 on the child, leaving the launcher
  alone. This is best effort. A program may have spawned threads already.
  The command still runs if the OS declines. Use `AK_AUTO_TRACE=1` to see
  the outcome. Omit the flag to keep normal priority.
- `ak auto status --json` reports the physical ceiling, busy slots, pending
  adaptive commands and the current worker and admission budget. It reveals
  no command arguments or session keys. The snapshot can change immediately.

The private installation stores a client, shims, lock files, a mode marker
and a receipt under `~/.local/share/agentkernel/auto`. Run
`./bin/ak auto uninstall` after jobs drain to remove them. Restart old
agent shells to discard stale paths. Uninstall before switching setup modes.

## Set up once

In a **regular terminal**, enter the trusted AgentKernel source directory. You need Go 1.24+ and Make on macOS or Linux, using Zsh or Bash. This command builds the client, detects tools on your PATH, and updates [startup settings](#settings-and-rollback) for your user. You only need to do it once across projects.

```sh
make auto-install
```

Look for `make` and your other tools on the `Tools` line. The installer only includes executables it can find. Run it again after adding a tool or updating the source. The demo and the optional server are both unnecessary for this path.

## Verify the route

**Restart your client.** Open the AgentKernel directory inside Codex or Claude Code, start a fresh session and send this instruction. If you use both, check each separately.

> Run `make -C examples check` and show me the output.

The [example target](../../examples/Makefile) only checks this invocation. It does not run your test suite or edit settings.

| Output | What it means |
| --- | --- |
| `AgentKernel active (local)` | Make used a local slot. Go back to your own project and use the usual commands. |
| `AgentKernel inactive` | This call bypassed the queue. Check that you used a new agent session, not the terminal used for setup. Remove `AK_AUTO=0` and look for `make` under `./bin/ak auto status`. |
| `AgentKernel active (pool)` | This command ran under a managed pool grant. See [pool mode](#optional-ripsaw-pool). |
| `No such file or directory` | Make sure the agent has opened the folder containing `examples/Makefile`. |

**Check a specific tool in your project.** Make passing does not prove another tool is routed. If your project uses npm tests, ask the agent to run the following command to see the route and wait time.

```sh
AK_AUTO_TRACE=1 npm test
```

An example trace is `ak auto: agent=codex tool=npm mode=local waited_ms=0 policy=balanced limit=2 yields=0`. The client reports the tool and wait time on stderr. If the trace is missing, check for an absolute executable path or a different `PATH` in the project.

## Manage the queue

Run `./bin/ak auto status` to see occupied slots, waiting commands and the budget if a job started now. `Outside an agent shell` is normal in a regular terminal.

- **Fresh install** · Up to three commands on four or more CPUs, two on smaller hosts. The actual limit can shrink to one. To change the ceiling, wait for jobs to finish and run `./bin/ak auto install --slots 2` with a value from 1 to 32.
- **Upgrade** · Run `make auto-install` again from the updated source and restart both clients. The installer refreshes its private copy and keeps the existing ceiling. A previous two-slot setup stays at two unless you explicitly change it.
- **Session turns** · If Codex has a backlog and Claude Code arrives while every slot is busy, the new session can take the next opening ahead of another Codex job. A single session can use every idle slot. Equal rounds have no fixed order. The scheduler cannot interrupt a running command or promise an equal CPU share.
- **Pressure** · Before launch the wrapper checks CPU capacity, recent load and memory signals. A warning reduces the budget. Critical memory pressure admits one command at a time. Active jobs finish normally. For eligible Go and Cargo invocations the child receives `GOMAXPROCS` or `CARGO_BUILD_JOBS`. The wrapper respects explicit controls, including Go parallel flags, Cargo job settings and detected Cargo configuration. Make, npm and other tools share admission only.

`AK_AUTO_TRACE=1 go test ./...` reports the grant reason, effective limit, how many times this command yielded at handoff and any injected worker setting. To compare with a static limit, use `AK_AUTO=fixed go test ./...`. This still holds a physical slot but skips session turns and worker settings. `AK_AUTO=0` bypasses admission entirely. [Scheduling details](../architecture/design.md#automatic-local-admission)

## Coverage

| Examples | Routing |
| --- | --- |
| `make test`, `go build`, `go test`, `cargo check`, `cargo test` | Queued |
| `npm test`, `npm run build`, `pnpm test`, `yarn build`, `bun test` | Queued |
| `pytest`, `npx playwright test`, `cmake --build build`, `ctest`, `ninja` | Queued |
| `git status`, `npm install`, `npm run dev`, `go env`, `make clean` | Direct |
| `python -m pytest`, `./node_modules/.bin/playwright test`, built-in tools or remote jobs | Outside the installed entry points |

The [matcher](../../packages/cli/internal/autorun/match.go) sees separate arguments. Your
shell still handles pipelines, redirects and quoting. Explicit paths,
aliases, virtual environments, or changes to `PATH` may bypass the entry
points. Common watch, help and interactive options pass through. A script's
name cannot reveal everything it does, so opt out for long-running watchers.
Nested commands inside a scheduled build don't take another slot.

## Settings and rollback

- For Codex with Zsh, the installer adds a marked block to `~/.zshenv` and
  `~/.zprofile`. It prepends the private tool directory only when a Codex
  session is detected.
- For Codex with Bash, use `./bin/ak auto install --shell bash`.
  It sets `BASH_ENV` under `shell_environment_policy.set` in the
  [Codex configuration](https://developers.openai.com/codex/config-advanced/).
  The installer declines conflicting settings and ambiguous TOML syntax.
  It respects `CODEX_HOME` and defaults to `~/.codex/config.toml`.
- Claude Code uses a [SessionStart hook](https://code.claude.com/docs/en/hooks#persist-environment-variables)
  to add the same directory through `CLAUDE_ENV_FILE`. It adds one entry
  to `~/.claude/settings.json` or the settings under `CLAUDE_CONFIG_DIR`.
  No approval or sandbox settings change. Sessions with hooks disabled skip it.

Prefix a command with `AK_AUTO=0` to bypass routing once. To uninstall,
let queued and running commands finish. Use a regular terminal in the checkout.

```sh
make auto-uninstall
```

Use the same `HOME`, `CODEX_HOME` and `CLAUDE_CONFIG_DIR` as at installation.
A busy installation can be retried after the last job exits. Restart both
clients after uninstall so open shells forget cached command paths.

- **User settings.** Uninstall removes the Zsh blocks, Codex Bash settings
  and Claude Code startup entry it added. Existing empty files, other
  hooks, approval and sandbox settings, and subsequent user edits stay.
- **Private files.** Uninstall removes the copied client, command shims,
  Bash startup script, slot and session lock files, and activation manifest. Installer-created
  profiles and directories are removed only when empty. The original
  checkout and separately installed Ripsaw are outside this operation.
- **Conflicts.** If a managed file was replaced, linked or edited, inspect
  the reported path and retry after reconciling the change. Avoid deleting
  a whole configuration directory.

If an older uninstaller left private files behind, run the new uninstall
command again. Older installations did not record the origin of empty user
profiles or JSON containers, so ambiguous empty settings are preserved.

## What was verified

[Hosted client replay](https://github.com/xxwtiancai/AgentKernel/actions/runs/52450696000)
runs two real CLI processes at once. Codex 0.180.0 and Claude Code 2.1.150
used a Bash startup file on macOS. Gemini CLI 0.74.1 and Claude Code used
absolute private launchers on Linux. Deterministic responses requested a
single Make target from each client. The [harness](../../tests/integration/client_replay.py)
held the only slot until both calls were waiting, then checked one execution
per client, separate session keys and clean removal. No live model account
was used. Discovery tests for OpenCode, Copilot and Cursor CLI use fixture
executables. Orca itself was not exercised.

[Linux and macOS project trials](../benchmarks/auto-performance.md) compare fresh
installs with unwrapped commands. See the mixed rows for the time to
finish one late test, the whole batch and the change in peak memory.
The workloads run in GitHub Actions with agent markers.

The [first-run checks](../../tests/integration/test_onboarding.py) use disposable
homes on hosted Linux and macOS runners. They run Make through the generated
Zsh, Bash and Claude Code startup settings using test session identifiers,
then check that removal restores the previous files. The [package checks](../../scripts/smoke.py)
also run the example from each unpacked archive. These checks use no model accounts.

An earlier macOS check used Codex CLI 0.180.0 and Claude Code 2.1.150.
Deterministic local model responses requested one `make test` from each
real CLI. Both shell tools retained their sandbox markers. Two three-second
targets ran without overlap with one slot and overlapped for about three
seconds with two. This checks admission. The RC2 homepage charts measure
the separate, explicitly selected pool.

## Optional Ripsaw pool

Local turns count command starts. For measured CPU accounting, named locks
or interactive priority use the [explicit commands](usage.md).

Only select pool execution if every participant has
[equivalent permissions](../../SECURITY.md#trust-boundary). Start `./bin/ak serve`
in a separate terminal. In a checkout where you ran `make setup`, start
a trusted client with the following per-process settings.

```sh
AK_RIPSAW="$PWD/bin/ripsaw" AK_AUTO=pool AK_TRUST_POOL=1 codex
```

This route reuses `ak run` and groups by client session ID when available.
Restricted callers are refused when detected. Keep sandboxing enabled and
avoid setting these variables globally. Use `ak status` for the pool and
`ak auto status` for local slots.
