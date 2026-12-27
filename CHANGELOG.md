# Changelog

## Unreleased

### Release candidate 2

- Keep an attached writer queued if a low-space notice arrives before
  the receipt. A notice without a receipt still cannot mean success.
- Run both backend builds and both integration suites in `make verify`.
  Add `make ci` for offline evidence checks, fuzzing and verified packages
  in a separate output directory.
- Check 200 turns with two projects and unequal fanout, and 100 turns
  with competing foreground and background queues.

### Optional optimized server

- Added `ak serve`, attached descriptor transfer, bounded background overlap,
  root accounting within projects and operator-enabled interactive turns.
  Existing pools and cold stock auto-start remain available.
- Added `--transport`, `--interactive`, server policy controls and observable
  counters. Locks and Cargo jobservers retain their descriptor-aware helper.
- Extended the comparison harness with calibrated native controls, full
  foreground windows and checked Git, gofmt, Cargo and browser results.
- Added dual backend verification, race and fuzz tests, offline evidence
  checks, four reproducible packages and native package smoke jobs.

### First preview

- Added `ak doctor`, `run`, `status`, `why`, and `cancel` for an attached,
  version-checked local Ripsaw pool.
- Added project and root identity, opt-in session grouping, pinned memory
  estimates, disk claims, execution timeouts and named exclusivity.
- Preserved tool arguments through an in-memory launch envelope. Scoped
  cancellation to a connected server and a specific terminal receipt.
- Added opt-in Cargo jobserver and Playwright worker controls.
- Added offline policy replay, real backend and tool checks, and a paired
  local comparison harness with retained failure data.

This is a development preview. No public release or package has been issued.
