# Operating one local pool

For the automatic local limit in Codex and Claude Code, use `make auto-install`
in a source checkout or `./ak auto install` in a binary archive. See [agent setup](https://github.com/xxwtiancai/AgentKernel/blob/main/docs/guides/agents.md).
The instructions below cover the optional Ripsaw pool.

## Install and verify

Use Go 1.24+ on macOS or Linux. A macOS backend build needs the Command
Line Tools for Xcode. `make setup` also uses Git and Python 3.9+ to build
the optional pool extension. It writes to `bin/` under this checkout
without starting a service or editing shell profiles. For a user-managed
Go bin directory with just the stock path, use

```sh
go install github.com/shreeve/ripsaw/cmd/ripsaw@v0.5.7
make install
```

The backend lookup order is an absolute `AK_RIPSAW` override, a regular
executable named `ripsaw` beside `ak` without group or world write permission,
then the caller's PATH. Use a trusted installation directory. The client
reads embedded Go build information and accepts v0.5.7 or clean revision
`c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6`. Build metadata checks compatibility.
Verify the origin of binaries separately.

Run `ak doctor --json` from each client. Compare `pool.pool_id`, and for a
live pool also compare `pid`, `pool_started_ms`, `pool_version`, `budget`,
`sample_ms`, `accounting` and `disk_mode`. Matching group names are
insufficient. With no live pool, `running` is false, and there is no live
budget or measured headroom. The next managed command can start Ripsaw.

The default endpoint is `ripsaw/pool.sock` under the OS user cache
directory. Keep `RIPSAW_HOME` unset to share the stock pool. If overriding it,
use the **same** short, absolute, user-owned directory with mode 0700 for all
clients. Each separate directory creates an independent budget. Ripsaw
auto-start normally observes disk pacing in an isolated directory. The shared
pool normally uses automatic pacing and may have user-specific settings.
Only a live snapshot reports what is in effect.

`ready` is a compatibility and environment check.
`optimized_server_installed` indicates that a compatible local helper is
present. Only the running pool's version shows which server is active.
`trust_env` records the
operator assertion. Review the [trust boundary](../SECURITY.md) before
managed execution. A backend started from a less restricted terminal must
never be used to execute commands for a sandboxed agent. Check a small
command from both callers, in separate terminals, before wider rollout.

## Select the server

`ak run` uses the active pool. If none is running, an ordinary managed
command can auto-start the pinned stock server. To use the optimized path
explicitly, first check `ak status --json` for **all** work, including
`other_runs`. Coordinate with the other callers. Drain any existing pool,
then use `ripsaw stop` on that endpoint. Start the extension in a trusted
foreground terminal.

```sh
ak serve --ak-nice=8 --ak-interactive=true
```

The CLI looks for a locally built `ak-pool` beside itself or at the absolute
path in `AK_POOL`. A regular executable with the expected Go entry point,
build tag and restricted write permissions is required. A new server
refuses to replace a live one. With a binary archive, build the helper
from its root using `python3 pool/build.py --out "$PWD/ak-pool" --test`.
The build checks the stock source archive before applying the patch.

On another terminal with identical permissions, submit an ordinary and an
interactive command. All options before `--` belong to `ak`.

```sh
ak run --trust-pool --session build --group-by session -- go test ./... &
ak run --trust-pool --session review --group-by session --interactive -- gofmt -l internal
wait
ak status --json
```

| Server option | Default | Effect |
| --- | --- | --- |
| `--cpus N`, `--max N`, `--sample D` | Up to 2 CPU units, 2 live tasks, 100 ms | The default budget follows smaller automatic quotas. An explicit upstream CPU setting overrides it. |
| `--idle D` | 0 | Run until stopped. Status polling on the extension does not extend a nonzero idle deadline. |
| `--host-idle=true`, `--ak-burst=true` | Both on | Allow a second managed task only within the private budget and pressure checks when the host-idle gate alone blocks it. |
| `--ak-burst=false` | Optional override | Keep the strict host-idle limit. Disabling host feedback entirely with `--host-idle=false` removes that limit for all clients. |
| `--ak-reserve=true` | On | Hold a borrowed slot for a competing root during the first managed launch's initial CPU measurement. |
| `--ak-interactive=true` | Off | Allow one marked foreground preference before ordinary work gets a turn. The operator must trust all participating clients. |
| `--ak-nice N` | 0 | Best-effort nice increment from 0 to 19 on newly launched managed background children. The OS can cap or refuse it. |
| `--ak-spawn=false` | Native launch on where supported | Opt out of Darwin's direct spawn path. Linux keeps the original cgroup-aware launch. |

Check `pool_version` for `akpool-v1` and `ak_profile` for `balanced`,
`strict` or `budget`. `ak_inline_starts` counts successful attached launches.
`ak_overlaps` counts starts that needed the host-idle exception.
`ak_protecting` shows suspension after repeated late ticks. `ak_nice_starts`
counts successful priority adjustments. `ak_reserve`, `ak_interactive`
and `ak_native` describe capabilities enabled on this server. False or zero
extension fields may be omitted. Check counters across two snapshots of
the same PID and start time. Host utilization, pool CPU estimates and
kernel enforcement are separate observations.

## Commands

| Command | Behavior |
| --- | --- |
| `ak serve [options]` | Start the opt-in foreground server on the shared endpoint. |
| `ak run -- [command] [args...]` | Submit exactly one foreground invocation, without retry. Requires a trusted pool or an inherited parent grant. |
| `ak run --dry-run -- ...` | Print a JSON plan without executing any program. The planned route assumes a compatible installation. |
| `ak run --direct -- ...` | Run locally in the caller's process. No pool, receipt, new resource settings or adaptation. |
| `ak status [--json]` | List recognized live requests. Other clients contribute to the pool totals and `other_runs`, without revealing their commands. |
| `ak why [--json] ID` | Look for a live request first, then its retained terminal receipt. |
| `ak cancel [--json] ID` | Cancel one live request only after verifying the connection, run identity and stable label. Await the matching terminal receipt. |
| `ak replay FILE` or `ak replay -` | Simulate event input offline. See [replay](replay.md). |
| `ak version` | Print the build, platform and supported backend. |

All `ak run` options must precede the literal `--`. Arguments after that
separator belong to the tool, including any subsequent separators. Only ask
for a shell with a deliberate invocation of a shell such as `sh -c`.
Shell functions and aliases are not executables. Foreground tools that need
a controlling terminal or perform their own job control may need `--direct`.

| Option | Meaning |
| --- | --- |
| `--trust-pool` | Assert the same permission boundary. Equivalent to `AK_TRUST_POOL=1` for a trusted process tree. |
| `--project KEY` | Stable project identity. Falls back to `AK_PROJECT`, then the nearest directory with a .git entry or the working directory. |
| `--session KEY` | Stable root session identity. Falls back to `AK_SESSION`. Use the same key for children. |
| `--group-by project` | Default stock fairness account per project. Session IDs remain visible as fingerprints. |
| `--group-by session` | Share CPU accounting across siblings in their project on the extension. Stock uses a project per pair. Requires a stable session. |
| `--transport auto` | Prefer the attached request on a compatible live pool. A named lock or new Cargo jobserver still needs the stock client and helper. |
| `--transport attached` | Require the optimized submission path. Incompatible options or a missing server fail before submission. |
| `--transport cli` | Force the stock client. An optimized server, if present, still owns admission. |
| `--interactive` | Request an authorized preference on an attached command. No lock or new Cargo jobserver. This flag never preempts a running job. |
| `--lock KEY` | One named exclusive resource across cooperating clients and projects. Takes precedence over default project grouping. Cannot combine with session grouping. |
| `--memory SIZE` | Pinned memory need. It cannot become a hard limit. |
| `--disk SIZE` | Expected temporary space on the working filesystem. A tool writing to another volume must account for that separately. |
| `--timeout 45s` | Execution timeout after admission. Queue time is excluded. |
| `--id-file PATH` | Create a new 0600 file with the random request ID before submitting. Existing paths are refused. Presence of this file does not prove acceptance. |
| `--cargo-jobs N` | Request an attached Cargo jobserver including one implicit job. |
| `--workers N` | Authorize a Playwright CLI worker count. It can override a dynamic configuration. |
| `--tool-version V` | Supply a trusted version, or use `AK_CARGO_VERSION` or `AK_PLAYWRIGHT_VERSION`. See [adapter precedence](adapters.md). |

Sizes accept an integer in bytes or binary K, M, G or T, including forms
like `512MiB`. Worker limits accept 1 through 65,535. A child with an inherited
grant or valid parent jobserver runs directly. Place resource options on the
outermost call. Recursive submissions that ask for another exclusive or new
limits fail before acquiring any additional grant.

The wrapper reserves `AK_ACTIVE`, `AK_PROJECT`, `AK_SESSION`, `AK_REQUEST_ID`,
`_AK_ARGV_V1*` and `_AK_LOCK_V1`. The backend adds its own `RIPSAW_*` fields.
Attached requests use a private byte field in a 16 MiB protocol envelope.
On the stock helper path the encoded arguments travel in the environment
until exec, which expands their size by roughly one-third. The OS limit on total environment
and argument bytes still applies. Prefer a tool's native response file for
very large inputs. Non-UTF-8 argv is supported. Working directories, helper
paths and transmitted environment values must be valid UTF-8.

## Investigate a wait

Request IDs have the form `ak_` plus 32 lowercase hexadecimal characters.
Always pass that entire value to `why` and `cancel`. A numeric backend run
ID can be reused after a restart.

| Typical `blocked_by` | Check | Release condition |
| --- | --- | --- |
| `cpu` or `measuring launch` | Compare `available`, `host_idle`, and `usage.pending` | A task finishes or a sample shows sufficient room. |
| `session turn` | A sibling is still unmeasured and the second slot would require borrowing | A competing root may enter. The first usable reading or completion ends the grace. |
| `label limit` | Check for a live holder of the same named resource | The existing holder exits and the pool confirms termination. |
| `memory need` or `memory turn` | Compare the declared need and outstanding growth with visible free memory | More memory becomes available or an older reservation clears. |
| `memory pressure` | Review host pressure separately from the task's estimate | Host recovery or a backend-specific exception. AgentKernel refuses detected severe pressure before submission and rechecks macOS at launch. |
| `disk space` or `disk turn` | Check working volume, declared need and reserve | Writers finish or the filesystem has more free space. |
| `live limit` or `fair share` | Check pool concurrency and active projects | A slot or the next fair scheduling opportunity becomes available. |

The stock pool can start its first command when memory readings are absent
or headroom is below the declared need. Linux cgroup availability varies.
On macOS the backend can terminate a runaway process group whose measured
footprint exceeds physical RAM. Read the [stock platform notes](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/PLATFORMS.md).
Neither a worker count nor a CPU budget binds processes to cores.

## Receipts and recovery

`submitted_ms`, `started_ms` and `ended_ms` are backend wall-clock times in
Unix milliseconds. A missing start can mean cancellation while waiting.
`queue_ms` stops at the backend launch, before helper or tool initialization.
Terminal `waits_ms` is a coarse sample that can miss short waits.
`memory_peak_bytes` is a backend task-family peak where available. An
unmeasured `usage.pending` reading cannot show actual idle CPU.

| Result | Interpretation |
| --- | --- |
| Child exits normally | Its exit code is preserved, including a nonzero code. |
| Child dies from a signal | The stock backend returns 128 plus the signal number. |
| 124 / 130 / 137 | Possible timeout, cancellation, or memory termination. A command can itself return these codes. Check the receipt and stderr. |
| 125 / 126 / 127 | Possible failed safety check, launch error, or executable not found. |
| 1 / 2 from the CLI | Possible backend failure or argument error. Inspect diagnostics and correlate the request ID. |

1. After losing a client, use `ak status --json` and `ak why --json ID`.
   The backend cancels ordinary attached jobs on disconnect. A normal cancel
   sends TERM and can escalate to KILL. Processes leaving their supervised
   group may escape cleanup.
2. An unknown result returns a nonzero code. A terminal journal write is
   asynchronous and may be lost or rotated. Retry the **lookup** later.
   Never automatically resubmit work based on a missing record.
3. After a pool crash, first check for surviving tasks and partial side effects.
   Named requests use a private, nonblocking advisory guard. A surviving holder
   that keeps its inherited descriptor causes the replacement to return 125
   before running user code. Inspect that holder. Never unlink the guard file
   while a writer might hold it. Tools that close descriptors or outlive their
   parent need their own native locking.
4. To roll back, stop submitting and drain **all** clients. Confirm that
   `runs` is empty and `other_runs` is zero. Stop the foreground server with
   `ripsaw stop`. Omit `--interactive` and any forced attached transport.
   Resume ordinary `ak run` or launch stock Ripsaw on the same endpoint.
   Check its PID and version before continuing. Live upgrade handover is
   disabled on the extension. Keep the pool directory and any lock files
   intact throughout the change.
