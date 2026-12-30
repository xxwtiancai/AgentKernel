# Contributing

Start with one reproducible user problem. For a scheduler change, include a
small trace, the existing tool or backend behavior, and a criterion for
abandoning the idea. Keep live-path and offline-simulation claims separate.

## Local development

Use Go 1.24 or newer, Python 3.9 or newer, Git and Make on macOS or Linux.
The CLI module uses only the standard library. The stock and optimized
backend builds need the pinned Ripsaw sources and a native toolchain,
including Xcode Command Line Tools on macOS.

When a system Go installation is unavailable, you can place a trusted
Go distribution or a link to its root at `.local/go`. The Makefile only
uses that ignored directory when there is no `go` on PATH. Nothing
downloads a replacement toolchain or changes a global shell profile.

```sh
make ci            # complete local gate and isolated dist/ci/ packages
make check         # formatting, vet, modules, unit tests, harness and replay
make race          # Go race detector
make setup         # build ak, pinned ripsaw and tested ak-pool under bin/
make integration   # exercise disposable stock pools and real clients
AK_TEST_POOL="$PWD/bin/ak-pool" make integration
make verify        # check, rebuild both backends, race and both integration modes
make check-tools   # check the README demo, Git and gofmt after setup
make fuzz          # three bounded Go fuzz targets
make evidence      # recompute the recorded benchmark summaries offline
make pool POOL_TEST_FLAGS=--race  # race-check the pinned overlay packages
make perf BLOCKS=3  # new measurements/ directory, no shared pool
```

The local `make ci` target exercises the host toolchain, bounded fuzzing,
historical evidence, repeated cross-builds and the native bundle. It
writes its release checksums under `dist/ci` so existing candidate
manifests stay intact. Only hosted CI runs the independent OS and
toolchain matrix. `make check` is suitable for work without installed
backends.

Read the [overlay guide](packages/cli/pool/README.md) before editing the optional
server. Files under `packages/cli/pool/_policy` and `packages/cli/pool/_server` need the isolated
build to compile and run their tests.

Use `make fmt` to format Go files. Each integration case creates its own
private directory and uses bounded commands. Do not point destructive failure
tests at a user's active pool. Verify adapter changes with the
[real tool fixtures](benchmarks/tools/README.md) as well as unit tests.

## CI and performance

The [CI workflow](.github/workflows/ci.yml) runs on pull requests, merge
queues, pushes to main and version tags, and manual dispatch. It verifies
the minimum and stable Go toolchains on Linux and macOS. The stable jobs
also run the race detector on the CLI and overlay, then check actual
Git and gofmt output from two competing sessions. Linux stable adds short, bounded fuzz runs
and recomputes the checked-in comparisons. Each job tests the two
execution modes separately. The generated CLI packages must then pass
[archive and native smoke checks](docs/guides/releasing.md). Use `CI gate` as a
single required check for branch protection. Each native job assembles
the tested CLI and backends into a runtime, then verifies the extracted
programs without relying on a developer installation.

For a fresh comparison, dispatch [Paired performance](.github/workflows/performance.yml)
on a single hosted macOS or Linux runner. Use three blocks for a smoke check
or thirty for a longer comparison. The [shared script](benchmarks/run.sh)
records six synthetic workloads and two streams of real Git and gofmt
commands. It writes a Markdown table to the job summary. The artifact
contains versions, original measurements and JSON reports for 30 days,
including partial evidence if measurement fails. Recompute each synthetic
file with `python3 benchmarks/compare.py --report measurements/core.jsonl`
(substitute `stream` or `interact` as needed). Use
`python3 benchmarks/tools/checks.py --report measurements/checks.jsonl`
for the native commands. Interpret latency, fairness, throughput and incomplete trials
together. Runner noise makes a single timing threshold unsuitable for a
required pull-request check.

For a deliberate new benchmark archive, review the sanitized traces
and rerun the relevant report first. Regenerate the checked-in index with
`python3 benchmarks/evidence.py --write`. Inspect changes to both the raw and
report digests. Do not refresh the index just to silence a failed check.

Run `make charts` to rebuild the English and Chinese figures from the four
indexed RC2 traces. The bars use each configuration's measurements, while
the percentages and intervals come from the paired reports. `make evidence`
checks the generated SVGs byte for byte in CI. When publishing new artwork,
commit the assets first, then pin the affected jsDelivr links in both READMEs
and performance reports to that commit. Keep the local image paths intact.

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

See the [design and evidence](docs/architecture/design.md), [local benchmark protocol](benchmarks/README.md)
and [release checks](docs/guides/releasing.md). Report sensitive issues through
[SECURITY.md](SECURITY.md).
