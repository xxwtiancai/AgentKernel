# Checking a local release candidate

The build does not publish, tag, sign or upload anything. Use a clean
checkout and record the source commit, Go and Python versions, and
backend revision alongside the result.

## 1. Verify the checkout

```sh
git status --short
go version
python3 --version
make setup
make verify
go mod tidy
git diff --exit-code
```

Review the [evidence](evaluation.md), including regressions. If an adapter
changes, repeat the [tool checks](../bench/tools/README.md). If the backend
changes, re-check build identification, the status and cancellation
protocol, launch flags, signal handling, and journal fields against that
exact version. Run the independent-client checks on both target systems.

## 2. Build locally

```sh
make release VERSION=v0.1.0-rc.1
(cd dist && shasum -a 256 -c SHA256SUMS)
```

Use `sha256sum --check SHA256SUMS` on a Linux system without `shasum`.
Each operating system and architecture pair has a separate tarball under
`dist/`. The included CLI uses the Go standard library with cgo disabled.
Ripsaw is installed separately. Application archives deliberately omit
third-party executables, raw traces and machine-specific settings.

The packager sorts members, fixes permissions, removes path and VCS
information from the binary build and normalizes gzip and tar timestamps.
Rebuild with the same toolchain and compare all four hashes. This checks
byte stability in that environment. A digest alone cannot verify the person
or service that produced it.

## 3. Exercise each available target

Extract into a fresh directory. Check `./ak version`, replay the mixed
fixture and inspect the help text. Install or point to a compatible Ripsaw,
run `./ak doctor`, and run a disposable trusted foreground command with a
known exit code. A successful cross-build does not verify runtime behavior
on another architecture.

Release archives built here have no Apple Developer ID signature or
notarization. A public release needs a separately authorized repository,
a name decision, configured maintainer and disclosure channels, and a
review of distribution and signing requirements.

## Local preview verification

The local `v0.1.0-rc.1` archives were built twice with Go 1.26.12 on macOS
arm64 and compared byte for byte. The extracted macOS arm64 executable
was checked with both [agent command runners and the real tool fixtures](../bench/results/rc1-darwin-arm64.json).
In that additional paired smoke check the command lifetimes overlapped for
3,368 ms. Both tools reached two concurrent jobs. This separate release
smoke check is not part of the timed benchmark blocks.

| Target | Runtime verification |
| --- | --- |
| macOS arm64 | Local build, full suite and extracted CLI with real tools |
| Linux arm64 | Full suite and extracted CLI in a network-disabled, non-root container |
| Linux amd64 | Extracted CLI replay and foreground smoke under Docker's x86 translation, using the native arm64 server |
| macOS amd64 | Cross-built and checked the Mach-O header and Go build metadata. The local machine rejected x86 execution with `Bad CPU type in executable`. No Intel runtime result. |

These are local checks. The repository's hosted CI workflow has not run.
A checksum manifest covers the compressed archives, while the JSON fixture
records the digest of the extracted executable.
