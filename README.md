# AgentKernel

**One local queue for commands from multiple coding agents.**

[简体中文](README.zh-CN.md) · [Operations](docs/operations.md) · [Design](docs/design.md) · [Measurements](docs/evaluation.md) · [Contributing](CONTRIBUTING.md)

When one terminal is building Rust and another starts a browser suite, each
tool sees the same machine. `ak` lets cooperating callers share a CPU budget,
declare memory and disk needs, and keep two writers away from the same output
directory. The command stays in the foreground. You can inspect a wait or
cancel a particular request from a different terminal.

**Development preview** · macOS and Linux · Go 1.24+ · MIT

The live path uses [Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/v0.5.7).
The Go module has no third-party library dependencies. A separate offline
simulator tests proposed policies without changing live scheduling.

## Start in two terminals

Build both executables in this checkout with Go and Make. On macOS, install
the Command Line Tools for Xcode first. No system service or global PATH
change is required.

```sh
make setup
./bin/ak doctor
```

Check that the two terminals have **the same permissions and pool ID**.
The server starts the command. Use `--trust-pool` only inside a shared
permission boundary. A common Unix user cannot establish sandbox equivalence.
Read the [security policy](SECURITY.md) before connecting an agent.

In terminal A, hold a named resource for 20 seconds.

```sh
./bin/ak run --trust-pool --session build --lock shared-target -- sleep 20
```

In terminal B, request that resource, then inspect the queue.

```sh
./bin/ak run --trust-pool --session check --lock shared-target -- echo ready &
./bin/ak status
```

If the new client is still starting, run `./bin/ak status` again.
Once both submissions are visible, the second request waits with
`label limit`. After the first exits, the second prints `ready`. To inspect or
cancel a live request, copy its full `ak_…` ID from status.

```sh
./bin/ak why "$ID" --json
./bin/ak cancel "$ID"
```

Use `--id-file` with a new path to capture the ID without changing stdout.
A recorded ID alone does not prove that the command started. After a lost
connection, check the original request before retrying.

The [launcher guide](examples/launchers.md) shows shell and Python integration.

## Choose the right control

| Situation | Suggested option | Scope |
| --- | --- | --- |
| Shared output directory | `--lock KEY` | One live holder for this explicitly named resource across projects |
| Known transient demand | `--memory 2GiB --disk 1GiB` | Pinned memory estimate and working-volume space estimate |
| One root floods a project | `--session ROOT --group-by session` | Use a stock fairness account per project and root pair, consistently across clients |
| An already managed command calls `ak` | No additional resource flags | Inherit the existing grant and parent jobserver |
| A short local operation needs no coordination | `--direct` or the original command | Bypass the pool explicitly |

Default grouping is by project. `--session` identifies related work and
propagates to children. Opt-in session grouping can increase the share of
projects that have many roots. Use stable launcher-assigned keys. Do not use
a prompt, secret, or random per-command value as a grouping key.

### Cargo and Playwright

Inspect planned changes offline first. Supply the installed tool version
and a concurrency setting authorized for this project.

```sh
./bin/ak run --dry-run --cargo-jobs 4 --tool-version 1.101.0 -- cargo build
./bin/ak run --dry-run --workers 2 --tool-version 1.62.1 -- playwright test
```

For the actual tools on your PATH, run from the project using your installed
`ak` or its absolute path.

```sh
ak run --trust-pool --session rust --cargo-jobs 4 \
  --tool-version "$(cargo --version)" -- cargo build

ak run --trust-pool --session web --workers 2 \
  --tool-version "$(playwright --version)" -- playwright test
```

Cargo can borrow extra jobserver tokens up to the cap. Playwright receives
a fixed worker argument. An explicit native jobs or workers flag wins.
Unknown wrappers keep their original arguments. See
[adapter compatibility](docs/adapters.md) for version, configuration and
inheritance rules.

## Replay a scheduling decision

```sh
make build
./bin/ak replay examples/replay/mixed.json
```

This trace starts `a → b → d → c`. With 4 CPU units available after `a`,
`b` takes its allowed 3-worker option and retains its full 12 GiB memory
claim. The smaller `d` can pass once. After `d` and `a` finish, `c` fits.

The [replay guide](docs/replay.md) also covers simultaneous arrivals,
a 10-to-1 fanout, missing measurements, and restoring capacity after idle
samples. Live commands **do not** use these experimental decisions.

## What has been verified?

In a 30-block local comparison, named locks completed 120/120 tasks versus
65/120 under direct contention. Configured stock Ripsaw also reached
120/120. Opt-in session grouping shortened the small session's wait inside
AgentKernel, while a restrictive two-CPU pool reduced mixed-workload
throughput versus direct execution. Read the [controls and uncertainty](docs/evaluation.md)
before adopting a setting.

- Real separate client processes, shared-pool discovery, argv and stream
  fidelity, queue and running cancellation, stale IDs, client loss, pool
  loss, and nested calls are covered by [integration tests](integration/foreground_test.go).
- [Real tool fixtures](bench/tools/README.md) record overlapping Cargo build
  scripts and Playwright worker processes. These counts do not measure
  CPU isolation or application correctness.
- [Paired local measurements](docs/evaluation.md) include failed work,
  direct execution, static limits and configured native Ripsaw. No general
  speedup or protection of unwrapped workloads is claimed.

```sh
make verify    # after make setup, requires Python 3.9+
```

AgentKernel does not intercept every shell command, preempt arbitrary
processes, authorize work on another host, or supervise detached services.
Read [operations and recovery](docs/operations.md) for exit codes, the
backend journal and the limits of post-crash protection.

## Project

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changes](CHANGELOG.md)

This repository contains an independent local scheduling CLI. It is
unrelated to [thrashr888/agentkernel](https://github.com/thrashr888/agentkernel).
