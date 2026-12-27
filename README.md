# AgentKernel

**One local queue for commands from multiple coding agents.**

[简体中文](README.zh-CN.md) · [Operations](docs/operations.md) · [Design](docs/design.md) · [Measurements](docs/performance.md) · [CI](.github/workflows/ci.yml) · [Contributing](CONTRIBUTING.md)

When one terminal is building Rust and another starts a browser suite, each
tool sees the same machine. `ak` lets cooperating callers share a CPU budget,
declare memory and disk needs, and keep two writers away from the same output
directory. The command stays in the foreground. You can inspect a wait or
cancel a particular request from a different terminal.

**Development preview** · macOS and Linux · Go 1.24+ · MIT

The CLI uses the Go standard library. The default backend is
[Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/v0.5.7). For concurrent
development sessions, `ak serve` runs a small extension inside the same
admission loop. It can overlap a second managed command on a busy host,
share recent CPU usage among sibling requests and give an authorized short
check the next eligible turn. A normal `ak run` never replaces a live pool.

## Local measurements

The original two-command burst finished 44.28% below direct throughput.
In **600 new blocks** on the same busy Apple silicon Mac, `v0.2.0-rc.2`
finished **1.73% below direct** and **7.65% above tuned Ripsaw**. These
are separate campaigns. Each estimate below compares arms in the same blocks.

| Relative to tuned stock Ripsaw | Release change | 95% interval |
| --- | ---: | ---: |
| Two simultaneous jobs, throughput | +7.65% | +6.26% to +8.72% |
| Two simultaneous jobs, independent full-window P95 | +6.18% | +1.31% to +13.22% |
| Small-session wait P95 in 10-to-1 contention | −59.28% | −62.56% to −53.19% |
| Explicitly interactive return P95 | −51.43% | −59.46% to −36.08% |

The optimized arm completed 4,230/4,230 commands with a 200 ms sample
and no extra niceness. **Independent foreground latency missed its 5%
limit** on the burst and the sustained stream. Faster managed checks do
not establish a bound for unrelated applications. Keep the strict idle
gate with `--ak-burst=false` if that latency takes priority over throughput.

The [full evaluation](docs/performance.md) includes all configurations
and failures. The earlier candidate delivered 26.54% higher throughput
on Git and gofmt commands. A separate Cargo and Chromium comparison
measured +0.99% [−0.44%, +2.79%], an inconclusive difference.

## Start in two terminals

If you already have the [native runtime](docs/releasing.md), its three
programs are siblings. Run `./ak doctor` from the extracted directory and
use `./ak` in place of `./bin/ak` below. No local build is needed.

For a source checkout use Go 1.24+, Git, Make and Python 3.9+. macOS needs the Command Line
Tools for Xcode. This builds `bin/ak`, `bin/ripsaw` and `bin/ak-pool`
locally. No system service or global PATH change is required.

```sh
make setup
./bin/ak doctor
```

Check that the two terminals have **the same permissions and pool ID**.
The server starts the command. Use `--trust-pool` only inside a shared
permission boundary. A common Unix user cannot establish sandbox equivalence.
Read the [security policy](SECURITY.md) before connecting an agent.

### Opt in to the optimized pool

When the shared endpoint is idle, start the foreground server in terminal A.

```sh
./bin/ak serve --sample=200ms --ak-interactive=true
```

Use terminal B for a short check. Give each independent session a stable
root key. Use the same key for its children and omit `--interactive` on
ordinary background work.

```sh
./bin/ak run --trust-pool --transport=attached --session review \
  --group-by session --interactive -- /bin/echo ready
./bin/ak status --json
```

Check for `pool_version` equal to `akpool-v1`. These settings use the 200 ms profile
above. By default the server samples at 100 ms. Background priority
changes require an explicit `--ak-nice` increment. Without a live optimized server, the
ordinary auto-start path still starts stock Ripsaw. An explicit
`--transport=attached` fails if the optimized path is unavailable.
See [limits and rollback](docs/operations.md).

### Try a lock on either backend

Use two client terminals. If you started the foreground server, keep it
running in its own terminal. In client A, hold a resource for 20 seconds.

```sh
./bin/ak run --trust-pool --session build --lock shared-target -- sleep 20
```

In client B, request that resource, then inspect the queue.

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
| One root floods a project | `--session ROOT --group-by session` | Account for siblings together within their project on the optimized server |
| An already managed command calls `ak` | No additional resource flags | Inherit the existing grant and parent jobserver |
| A short local operation needs no coordination | `--direct` or the original command | Bypass the pool explicitly |

Default grouping is by project. `--session` identifies related work and
propagates to children. With `--group-by session`, the optimized server
keeps the project share. Stock Ripsaw uses a project per root pair, which
can increase the share of a many-root project. Use stable launcher-assigned keys. Do not use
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
samples. Live commands take fixed worker settings. Joint worker selection and
multi-resource lookahead are still offline experiments.

## What has been verified?

- Real separate client processes, shared-pool discovery, argv and stream
  fidelity, queue and running cancellation, stale IDs, client loss, pool
  loss, and nested calls are covered by [integration tests](integration/foreground_test.go).
- [Real tool fixtures](bench/tools/README.md) record overlapping Cargo build
  scripts and Playwright worker processes. These counts do not measure
  CPU isolation or application correctness.
- The [original comparison](docs/evaluation.md) retains early failures and static controls.
- [The comparison harness](bench/compare.md) retains failed commands and
  checks real outputs. These measurements cannot establish editor latency
  or universal speedups.

```sh
make ci         # full local gate, keeps test packages under dist/ci/
make verify     # rebuild and test both backends
make evidence   # re-evaluate archived measurements offline
make perf       # three fresh blocks, requires a new measurements/ directory
```

AgentKernel does not intercept every shell command, preempt arbitrary
processes, authorize work on another host, or supervise detached services.
Read [operations and recovery](docs/operations.md) for exit codes, the
backend journal and the limits of post-crash protection.

## Project

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changes](CHANGELOG.md)

This repository contains an independent local scheduling CLI. It is
unrelated to [thrashr888/agentkernel](https://github.com/thrashr888/agentkernel).
