# Maintaining the single-pool extension

The normal CLI still speaks to an unmodified
[Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6).
The optional server adds a bounded host-idle exception, hierarchical CPU
accounting, interactive turns and a versioned foreground transport. The
server owns one listener and one admission loop. See the
[design](../../../docs/architecture/design.md) for decisions and the
[operator guide](../../../docs/operations.md) for rollback.

| Source | Applied to | Responsibility |
| --- | --- | --- |
| [build.py](build.py) | A fresh temporary tree | Verify the module and exact archive contents, apply the patch, run selected tests and compile the server |
| [ripsaw.patch](ripsaw.patch) | Pinned upstream files | Connect the extension to receive, launch, sample, status and the pool's own grant operation |
| [_policy](_policy) | `internal/pool` | Root service counters, one-turn preference, launch accounting, admission checks and tests |
| [_server](_server) | `cmd/ripsaw` | Foreground wire validation, redaction, OS launch paths and tests |
| [identity.go](../internal/identity/identity.go) | `internal/identity` | Use one definition of the public task name and its stable label on both sides |

Go ignores packages starting with an underscore when traversing
`go test ./...`. They target the upstream module's internal types and
compile only in the temporary tree. Use the following checks from the
repository root.

```sh
make backend
make pool POOL_TEST_FLAGS=--race
make integration
AK_TEST_POOL="$PWD/bin/ak-pool" make integration
```

The pool build vets both modified packages, runs the upstream pool tests
including new admission cases, then runs the extension tests in the
server package. The optional race check targets the new tests in both
packages. The CLI integration suite starts real disposable servers. It
covers attached commands, the stock-client compatibility path, exact
cancellation and failed launches. The full upstream standalone CLI suite
is outside this build, since the helper accepts server operations only.

## Invariants to check in a change

- Only the pool's existing `Next` path can reserve a task. Observation
  cannot advance a turn or keep the optimized server alive. The existing
  reaper releases the upstream debit. Confirm a successful start once.
- A failed last-mile launch cannot spend an interactive preference or
  increment the extra-admission counter. A missing response must never
  cause a second submission.
- Apply root charges wherever the original job and project receive service.
  Include provisional launch cost, reconciliation and decay. A new sibling
  must share service while competitors remain queued.
- Respect active reservations, disk pacing, space and memory checks.
  Distinguish observed idle, missing readings and stale samples.
- The private executable, argv and env stay on the client connection.
  Status and history receive only the masked public command. Never use
  the native shortcut for a request requiring a jobserver, lock helper
  or delegated cgroup launcher.

## Changing the pin

Use a clean checkout of the new upstream revision. Review the protocol
byte, field names and defaults, status shape, journal, launch and reaping
order, grant checks, sample reconciliation and license before changing
the pin. Verify the module digest against an independent Go download.
Regenerate the zero-context patch from tracked upstream files only using
`git diff --no-ext-diff --unified=0` in that isolated checkout. Keep new
Go files in the overlay directories. The build accepts zero-context hunks
only after verifying the exact archive digest.

Update the pinned client metadata, fixture compatibility checks, attribution
and operator documentation together. A wire incompatibility also needs a
new negotiated protocol identifier. Preserve the original measurements
and run fresh comparisons with the new controls. Do not apply a previous
speed estimate to an unmeasured revision.
