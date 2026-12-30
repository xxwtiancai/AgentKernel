# Changelog

## Unreleased

- Coordinate multi-turn work through `agentkernel-scheduler/coordination`.
  In-memory teams can ask questions or wait for children without holding
  a turn. Platforms can call the same planner with their own state, grants
  and delivery receipts. See the [single-slot example](examples/coordination.mjs),
  [SQLite host](examples/sqlite/README.md) and [Paseo adapter](integrations/paseo/README.md).

- Embed the session scheduler in an existing Python or Node application.
  Both SDKs support weighted admission, resizing and queue snapshots
  without a CLI or service. [SDK guide](docs/api/README.md) ·
  [OpenSandbox examples](examples/opensandbox/README.md) ·
  [Interactive lab](examples/README.md).

- Run `make connect` once to share the queue across installed agent CLIs.
  Use `ak connect --no-hooks` for per-agent executable paths in IDEs and
  `ak disconnect` for selective removal. `ak agent` can generate its own
  session key. [Connection guide](docs/guides/agents.md#connect-multiple-agents).

- Connect another CLI with `ak agent` or schedule one command with `ak exec`.
  `ak auto install --no-hooks` prepares a private queue without changing
  startup settings. `ak auto status --json` reports queue occupancy and
  resource hints. `--background` requests lower priority on the scheduled
  child. [Local launchers](examples/launchers.md#share-the-local-queue).

- Give agent sessions turns by default and recheck CPU and memory pressure
  before each launch. Fresh installs use a ceiling of three commands on
  4+ CPUs and two elsewhere. Reinstalls keep the configured limit. Go and
  Cargo get worker hints when eligible. Use `AK_AUTO=fixed` for static
  admission. [Configuration and limitations](docs/guides/agents.md#manage-the-queue).

- Start from a clean checkout with `make auto-install`. Use
  `make -C examples check` in an agent session to check routing without
  running a project suite, and `make auto-uninstall` for removal.
  Both binary archives include the same verification target.

- Try the two-slot queue with `make demo` from a checkout or source ZIP.
  The demo uses three Make targets in a disposable home. Enabling agent
  integration is a separate choice. The [quick start](README.md#quick-start)
  and [中文首页](README.zh-CN.md#快速开始) show the same steps.

- Shorten local build handoff when all automatic slots are busy. One
  waiter gets the next free slot while the others block. No new service,
  writable queue or extra sandbox permission is required.

- Remove installed auto-routing files and restore user settings on uninstall.
  Preserve later edits, refuse cleanup during active work, and recognize
  private client files left by the previous uninstaller.

- Add [one-time agent setup](docs/guides/agents.md) for Codex and Claude Code.
  Matching builds and tests keep their sandbox and share local slots.
  Trusted callers can explicitly select the existing pool instead.

- Reject invalid cancellation acknowledgements and contradictory interim
  acceptance frames. Seven malformed-response cases now have regression tests.
- Add bilingual entry points, a [development status page](docs/progress.md)
  and a [revision map](docs/provenance.md) for the original measurements.

## v0.2.0-rc.2 · Local candidate

- Keep an attached writer queued if a low-space notice arrives before
  the receipt. A notice without a receipt still cannot mean success.
- Run both backend builds and both integration suites in `make verify`.
  Add `make ci` for offline evidence checks, fuzzing and verified packages
  in a separate output directory.
- Check 200 turns with two projects and unequal fanout, and 100 turns
  with competing foreground and background queues.

## v0.2.0-rc.1 · Local candidate

- Added `ak serve`, attached descriptor transfer, bounded background overlap,
  root accounting within projects and operator-enabled interactive turns.
  Existing pools and cold stock auto-start remain available.
- Added `--transport`, `--interactive`, server policy controls and observable
  counters. Locks and Cargo jobservers retain their descriptor-aware helper.
- Extended the comparison harness with calibrated native controls, full
  foreground windows and checked Git, gofmt, Cargo and browser results.
- Added dual backend verification, race and fuzz tests, offline evidence
  checks, four reproducible packages and native package smoke jobs.

## v0.1.0-rc.1 · First local preview

- Added `ak doctor`, `run`, `status`, `why`, and `cancel` for an attached,
  version-checked local Ripsaw pool.
- Added project and root identity, opt-in session grouping, pinned memory
  estimates, disk claims, execution timeouts and named exclusivity.
- Preserved tool arguments through an in-memory launch envelope. Scoped
  cancellation to a connected server and a specific terminal receipt.
- Added opt-in Cargo jobserver and Playwright worker controls.
- Added offline policy replay, real backend and tool checks, and a paired
  local comparison harness with retained failure data.

Version names above identify locally tested artifacts. See [build and release checks](docs/guides/releasing.md).
