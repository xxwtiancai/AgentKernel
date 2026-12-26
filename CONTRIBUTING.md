# Contributing

Start with one reproducible user problem. For a scheduler change, include a
small trace, the existing tool or backend behavior, and a criterion for
abandoning the idea. Keep live-path and offline-simulation claims separate.

## Local development

Use Go 1.24 or newer, Python 3.9 or newer, and Make on macOS or Linux.
The Go module uses only the standard library. A macOS build of the separate
Ripsaw executable needs a working C toolchain.

```sh
make check         # formatting, vet, modules, unit tests, harness and replay
make race          # Go race detector
make setup         # build ak and install the pinned backend under bin/
make integration   # disposable pools and real foreground processes
make verify        # run all checks with the backend already available
```

Use `make fmt` to format Go files. Each integration case creates its own
private directory and uses bounded commands. Do not point destructive failure
tests at a user's active pool. Verify adapter changes with the
[real tool fixtures](bench/tools/README.md) as well as unit tests.

## Review expectations

1. Write a regression case showing what currently fails. Test both the
   blocking condition and its release. Repeated status reads must be passive.
2. Keep execution in one admission pool. Extend only direct, documented tool
   invocations. Preserve user overrides and refuse unsupported protections.
3. Keep examples synthetic and reports free of private paths, argv and raw
   logs. Never use successful runs alone to judge a performance change.
4. Keep changes small. Explain new dependencies, protocol assumptions and
   migration impact before introducing them. Update both quick starts when
   behavior changes.
5. Use an intent-first commit title. Explain why this approach fits the
   constraints and include relevant Git trailers such as `Tested:`,
   `Not-tested:`, `Rejected:`, and `Scope-risk:`.

See the [design and evidence](docs/design.md), [local benchmark protocol](bench/README.md)
and [release checks](docs/releasing.md). Report sensitive issues through
[SECURITY.md](SECURITY.md).
