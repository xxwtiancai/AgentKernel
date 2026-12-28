# Queue builds from Codex and Claude Code

[简体中文](agents.zh-CN.md) · [Project home](../README.md) · [Manual submission and locks](usage.md)

When one agent builds while another runs tests, each tool can independently
try to use all your CPU time. With automatic setup you can keep asking for
`npm test`. Matching commands wait for a slot and then run in their original
working directory and sandbox.

## Set up once

In a **regular terminal**, enter the trusted AgentKernel source directory. You need Go 1.24+ and Make on macOS or Linux, using Zsh or Bash. This command builds the client, detects tools on your PATH, and updates [startup settings](#settings-and-rollback) for your user. You only need to do it once across projects.

```sh
make auto-install
```

Look for `make` and your other tools on the `Tools` line. The installer only includes executables it can find. Run it again after adding a tool or updating the source. The demo and the optional server are both unnecessary for this path.

## Verify the route

**Restart your client.** Open the AgentKernel directory inside Codex or Claude Code, start a fresh session and send this instruction. If you use both, check each separately.

> Run `make -C examples check` and show me the output.

The [example target](../examples/Makefile) only checks this invocation. It does not run your test suite or edit settings.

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

An example trace is `ak auto: agent=codex tool=npm mode=local waited_ms=0`. The client reports the tool and wait time on stderr. If the trace is missing, check for an absolute executable path or a different `PATH` in the project.

## Manage the queue

Run `./bin/ak auto status` in the checkout to see occupied slots. `Outside an agent shell` is normal in a regular terminal. The default is two simultaneous top-level commands. To run one at a time, wait for all jobs to finish, then run `./bin/ak auto install --slots 1`. The limit accepts 1 to 32.

At capacity, one waiter looks for the next available slot. Newcomers cannot bypass that waiter. Ordering among the others is unspecified. [Measurement details](../bench/README.md#local-agent-handoff)

## Coverage

| Examples | Routing |
| --- | --- |
| `make test`, `go build`, `go test`, `cargo check`, `cargo test` | Queued |
| `npm test`, `npm run build`, `pnpm test`, `yarn build`, `bun test` | Queued |
| `pytest`, `npx playwright test`, `cmake --build build`, `ctest`, `ninja` | Queued |
| `git status`, `npm install`, `npm run dev`, `go env`, `make clean` | Direct |
| `python -m pytest`, `./node_modules/.bin/playwright test`, built-in tools or remote jobs | Outside the installed entry points |

The [matcher](../internal/autorun/match.go) sees separate arguments. Your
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
  Bash startup script, slots and activation manifest. Installer-created
  profiles and directories are removed only when empty. The original
  checkout and separately installed Ripsaw are outside this operation.
- **Conflicts.** If a managed file was replaced, linked or edited, inspect
  the reported path and retry after reconciling the change. Avoid deleting
  a whole configuration directory.

If an older uninstaller left private files behind, run the new uninstall
command again. Older installations did not record the origin of empty user
profiles or JSON containers, so ambiguous empty settings are preserved.

## What was verified

The [first-run checks](../integration/test_onboarding.py) use disposable
homes on hosted Linux and macOS runners. They run Make through the generated
Zsh, Bash and Claude Code startup settings using test session identifiers,
then check that removal restores the previous files. The [package checks](../scripts/smoke.py)
also run the example from each unpacked archive. These checks use no model accounts.

An earlier macOS check used Codex CLI 0.180.0 and Claude Code 2.1.150.
Deterministic local model responses requested one `make test` from each
real CLI. Both shell tools retained their sandbox markers. Two three-second
targets ran without overlap with one slot and overlapped for about three
seconds with two. This checks admission. The RC2 homepage charts measure
the separate, explicitly selected pool.

## Optional Ripsaw pool

The local limit counts top-level commands. It does not cap each tool's
workers or guarantee ordering, session fairness or interactive priority.
For named locks or priority use the [explicit commands](usage.md).

Only select pool execution if every participant has
[equivalent permissions](../SECURITY.md#trust-boundary). Start `./bin/ak serve`
in a separate terminal. In a checkout where you ran `make setup`, start
a trusted client with the following per-process settings.

```sh
AK_RIPSAW="$PWD/bin/ripsaw" AK_AUTO=pool AK_TRUST_POOL=1 codex
```

This route reuses `ak run` and groups by client session ID when available.
Restricted callers are refused when detected. Keep sandboxing enabled and
avoid setting these variables globally. Use `ak status` for the pool and
`ak auto status` for local slots.
