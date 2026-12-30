# Checking a local release candidate

Local builds write files under `bin/` and `dist/`. The CI workflow retains
candidate archives as run artifacts for 14 days. Neither path creates a
tag or public release. Use a clean checkout and record the source commit,
Go and Python versions, and backend revision alongside the result.

## 1. Verify the checkout

```sh
git status --short
go version
python3 --version
make ci
go mod tidy -diff
git diff --exit-code
```

Review the [current comparison](../benchmarks/performance.md) and [historical evidence](../benchmarks/evaluation.md), including regressions. If an adapter
changes, repeat the [tool checks](../../benchmarks/tools/README.md). If the backend
changes, re-check build identification, the status and cancellation
protocol, launch flags, signal handling, and journal fields against that
exact version. Run the independent-client checks on both target systems.

## 2. Build locally

```sh
make release-check VERSION=v0.0.0-local.1
(cd dist && shasum -a 256 -c SHA256SUMS)
```

Use `sha256sum --check SHA256SUMS` on a Linux system without `shasum`.
Each operating system and architecture pair has a separate tarball under
`dist/`. The included CLI uses the Go standard library with cgo disabled.
Ripsaw is installed separately. The archive includes an allowlist of
patch and Go source files needed by `python3 pool/build.py --out ./ak-pool`.
Build this optional helper on the target host. Application archives omit
third-party executables, native helpers, raw traces and machine settings.

The packager sorts members, fixes permissions, removes path and VCS
information from the binary build and normalizes gzip and tar timestamps.
`make release-check` repeats the build in a second output directory using
the same toolchain. A different hash aborts staging. `make release` is the
single-build variant. A digest alone cannot verify the person or service
that produced the file.

## 3. Exercise each available target

After `make backend`, run the smoke check against the candidate files.

```sh
make smoke VERSION=v0.0.0-local.1
make bundle VERSION=v0.0.0-local.1
```

It verifies the manifest and native target, checks all packaged source
bytes against the checkout, and replays the mixed fixture. It also runs
foreground commands with a known argument and exit code against separate
private servers. The optimized server is built from the archive itself.
An optimized test must show evidence of an inline launch.

The `bundle` target includes the smoke checks. It stages the tested CLI,
the stock Ripsaw executable and the freshly compiled `ak-pool` under
`dist/native/OS_ARCH/`. The runtime archive has its own `SHA256SUMS`.
The packager reopens that archive, compares all program bytes and source
assets, and exercises both private servers again without a backend
environment override. Users of the resulting runtime need compatible OS
libraries, but no Go or Python toolchain. Only the four CLI archives are
covered by the cross-platform two-build reproducibility gate.

In [CI](../../.github/workflows/ci.yml), a single Linux job builds all four
archives after the source checks succeed. Native Linux x64, Linux arm64,
macOS arm64 and macOS Intel [hosted runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)
[download the same artifact by ID](https://github.com/actions/download-artifact#download-artifacts-by-id)
and run these checks. Each retains its tested runtime as a separate
workflow artifact. Branch and pull-request builds use `v0.0.0-ci.RUN_NUMBER`.
For a version tag, the workflow validates the tag before passing it to
Make, builds the corresponding version and includes the tagged source
tree in the checksum manifest. Use the
artifact only if the entire workflow, including `CI gate`, succeeded.

Release archives built here have no Apple Developer ID signature or
notarization. Use [CI artifacts](https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml)
for the matching commit or build from source. A tagged release requires
a separate publication decision and a review of signing requirements.

## Local verification of v0.2.0-rc.2

The release corrects the order in which the attached client handles a
disk-space notice and a submission receipt. The initial Linux run on a
1,900 MiB temporary volume exposed the problem. On the corrected version
a waiting writer stayed attached, then started once after the holder
exited. A separate test cancels a blocked writer before it can start.
Neither test fills a disk.

The [record of packaged executables](../../benchmarks/results/runtime-v0.2.0-rc.2-darwin-arm64.json)
includes SHA-256 digests, both agent shell runners and actual tool
observations. On macOS the two backends each passed eight adapter
checks, including native overrides. The optimized server used five
direct attachments and three jobserver launches. The four portable
archives and the macOS runtime matched across independent builds.

| Target | Local check |
| --- | --- |
| macOS arm64 | Clean checkouts on Go 1.24.13 and 1.27.5, plus the release toolchain 1.26.12. Both server modes, actual tool execution and offline evidence |
| Linux arm64 | Go 1.26.12 in a network-disabled, non-root Debian container. Tests, race detector, fuzzing, both integrations and native runtime smoke passed with a digest-verified local module mirror |
| Linux amd64 | Statically linked CLI, stock server and optimized server exercised from the runtime archive under Docker's x86 translation |
| macOS amd64 | Cross-build, Mach-O and embedded Go target verified. Local x86 execution returned `Bad CPU type in executable` |

Native runtime checksums are per target in `dist/native/OS_ARCH/`.
The subsequent [public CI run for `ef541ae`](https://github.com/xxwtiancai/AgentKernel/actions/runs/52074181051)
passed all four native package jobs, including Intel Mac. That build
includes the later protocol checks. The local RC2 record above still
describes the earlier binary.

## Historical local preview verification

The local `v0.1.0-rc.1` archives were built twice with Go 1.26.12 on macOS
arm64 and compared byte for byte. The extracted macOS arm64 executable
was checked with both [agent command runners and the real tool fixtures](../../benchmarks/results/rc1-darwin-arm64.json).
In that additional paired smoke check the command lifetimes overlapped for
3,368 ms. Both tools reached two concurrent jobs. This separate release
smoke check is not part of the timed benchmark blocks.

| Target | Runtime verification |
| --- | --- |
| macOS arm64 | Local build, full suite and extracted CLI with real tools |
| Linux arm64 | Full suite and extracted CLI in a network-disabled, non-root container |
| Linux amd64 | Extracted CLI replay and foreground smoke under Docker's x86 translation, using the native arm64 server |
| macOS amd64 | Cross-built and checked the Mach-O header and Go build metadata. The local machine rejected x86 execution with `Bad CPU type in executable`. No Intel runtime result. |

These historical results are local checks. See the [workflow history](https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml) for hosted results by revision.
A checksum manifest covers the compressed archives, while the JSON fixture
records the digest of the extracted executable.
