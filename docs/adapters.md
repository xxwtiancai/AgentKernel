# Tool adapters

The planner takes an argument vector, the caller's working directory and
environment, a trusted tool version and an authorized concurrency setting.
It returns a launch decision. It never invokes a shell, probes an executable,
evaluates a project file or splits a command string. The result excludes the
argument vector from JSON.

| Invocation | Version policy | Authorized action | Effect |
| --- | --- | --- | --- |
| `cargo build`, `cargo check`, `cargo test` | Stable Cargo 1.x from 1.90.0 | Ask the attached Ripsaw client for `--jobserver --jobserver-max N` | Up to N cooperating build jobs, including the implicit first slot |
| `playwright test` | Stable Playwright Test 1.x from 1.56.0 | Insert `--workers=N` immediately after `test` | A single worker setting for the run |
| Wrappers, package managers, aliases, other commands | Any | Preserve arguments | The backend can still schedule the outer command |

These floors define the supported compatibility range. They do not imply that
every release was tested. Use a direct executable, including an absolute path
or `./node_modules/.bin/playwright`. A basename and a supplied version cannot
authenticate an executable. Use trusted binaries and a trusted search path.
Unknown versions, prereleases, omitted limits and unsupported command
forms leave the argument vector intact. Run the tool's own version command in
its intended environment when establishing compatibility.

## Preview a launch

Use the version of the actual executable. The numbers below are examples.
The previews need neither a running pool nor installed build and test tools.

```sh
ak run --dry-run --cargo-jobs 4 --tool-version 1.101.0 -- cargo build
ak run --dry-run --workers 3 --tool-version 1.62.1 -- playwright test
ak run --dry-run --workers 3 --tool-version 1.62.1 -- playwright test -j 1
```

The third command reports `preserve` and `explicit_workers`. A launcher's
`AK_CARGO_VERSION` or `AK_PLAYWRIGHT_VERSION` can supply the version when
`--tool-version` is absent. The two adapter limits are mutually exclusive.
For managed execution, omit `--dry-run` and specify `--trust-pool` only after
verifying that the caller and pool share a permission boundary.

## Transport and admission

These tool settings work with either server. The planner fixes any
authorized cap before submission. The optimized server can overlap two
managed commands under its additional checks. It never assumes that a
worker count is the command's measured CPU or memory demand.

The default transport uses an attached request with a live optimized
server. Cargo jobservers require the original client, which creates
and hands off the jobserver descriptors. Named locks also use the helper.
Both routes share one queue. A native `cargo -j` setting that suppressed
jobserver creation can use the attached path like other ordinary commands.
Forced attached execution and interactive preference reject an incompatible
new jobserver or lock. See [server selection](operations.md).

## Reading a decision

| Mode | Typical reason | Interpretation |
| --- | --- | --- |
| `inherit` | `nested`, `parent_jobserver` | Keep the caller's process context and avoid acquiring another grant |
| `preserve` | `unsupported_command`, `unsupported_version`, `no_limit` | No new tool-level control |
| `preserve` | `explicit_jobs`, `cargo_environment`, `cargo_config`, `jobserver_unavailable` | Leave Cargo and its build environment alone |
| `preserve` | `explicit_workers`, `interactive`, `informational`, `ambiguous_separator` | Keep the tool's existing settings and argument interpretation |
| `jobserver` | `cargo_jobserver` | Send the cap to Ripsaw. Leave Cargo's arguments unchanged |
| `workers` | `playwright_workers` | Send the selected count to Playwright as a single new argument |

Only controls created by the planner populate `jobs` or `workers`. An
explicit user setting such as `--workers=50%` remains in the original
arguments. The planner does not estimate a CPU or memory reservation from it.

## Cargo

Cargo can [ignore a command-line job count when an external jobserver is
present](https://github.com/rust-lang/cargo/blob/rust-1.90.0/src/cargo/core/compiler/build_config.rs#L77-L83).
To preserve user choices, a new jobserver is suppressed for any of these
conditions.

- `-j`, `--jobs`, including attached and packed forms, or `CARGO_BUILD_JOBS`.
- `--config`, directory-changing or unstable options, an existing
  `CARGO_MAKEFLAGS` setting, or make flags that already request concurrency
  or advertise a jobserver.
- A possible [Cargo configuration](https://doc.rust-lang.org/cargo/reference/config.html#hierarchical-structure)
  at `.cargo/config` or `.cargo/config.toml` in the working directory or its
  ancestors, or `config` or `config.toml` in Cargo home. Only file metadata
  is checked. Even an unrelated settings file suppresses adaptation because
  it can include other configuration. Uncertain paths also suppress it.

Flags after `cargo test --` belong to the test harness. A build limit does
not configure test threads. [Ripsaw's jobserver](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/cmd/ripsaw/jobserver.go)
adjusts extra tokens during a build. The count is an upper bound for
cooperating clients, independent of process-tree CPU and RSS. Build scripts
must [participate in the protocol](https://doc.rust-lang.org/cargo/reference/build-scripts.html#jobserver)
to coordinate their own parallel work.

## Playwright

An explicit AgentKernel worker setting authorizes a CLI override of the
project's potentially dynamic configuration. This can increase a lower
configured value. Omit the setting to retain the project's choice.
AgentKernel always preserves native `-j` and `--workers` arguments, including
percentages. Debug, UI and listing modes are also preserved. See the
[Playwright Test CLI](https://playwright.dev/docs/test-cli#common-options).

The adapter inserts the new argument before file filters and a literal
`--`. If a preceding option may consume that separator as a value, it
preserves the original command. For example, in
`playwright test --grep -- --workers=1`, the grep pattern is `--` and the
worker setting still belongs to Playwright. A worker may launch several
browser processes. The decision records a requested setting, independent of
how many workers the test suite actually needs.

## Inheritance

`AK_ACTIVE=1` and [`RIPSAW_ACTIVE=1`](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/RUNNERS.md#L163-L169)
mark an existing grant. `AK_SESSION` alone only groups related calls.
The adapter checks `CARGO_MAKEFLAGS`, `MAKEFLAGS` and `MFLAGS` for a named
FIFO or an inheritable pair of pipe descriptors. It recognizes the legacy
`--jobserver-fds` form and the final `--jobserver-auth` in each variable,
following the [Rust jobserver client's flag conventions](https://github.com/rust-lang/jobserver-rs/blob/0.1.33/src/lib.rs#L610-L635).
Transport checks neither acquire tokens nor establish that the other end is
still responding. These cooperative environment markers carry no security
authority. On an inherited call, put any new AgentKernel resource controls,
including `--workers` and `--cargo-jobs`, on the outermost submission.
The CLI rejects new control requests it cannot honor in an inherited grant.

## Verification

Run `go test -race ./packages/cli/internal/adapter` for the argument, version, config and
descriptor cases. Use `go test -fuzz=FuzzPlaywrightArgumentBoundaries -fuzztime=10s ./packages/cli/internal/adapter`
to exercise positional arguments. These tests establish planner behavior.
Verifying an actual limit also requires observing a real runner under load.
