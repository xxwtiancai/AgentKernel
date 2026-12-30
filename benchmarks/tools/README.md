# Verify actual tool concurrency

This fixture requires two existing tools, stable Cargo 1.90+ and a stable
1.x Playwright Test installation from 1.56. The CLI must resolve to
`@playwright/test/cli.js`. Go, Node, Python and the native linker must work in
the current environment. The fixture does not install packages or browsers.

```sh
make setup
python3 benchmarks/tools/verify.py --ak bin/ak --ripsaw bin/ripsaw \
  --playwright /path/to/node_modules/.bin/playwright --cargo /path/to/cargo
```

By default this checks the stock server. Add `--pool-binary bin/ak-pool`
to use the optimized server. That report also checks the split between the
three Cargo jobserver launches and the five direct attachments.

Pass `--browser /path/to/chromium` to run against a compatible local headless
Chromium executable. With that option, each test loads an in-memory document
and verifies its content. Without it, each test runs in a genuine Playwright
worker and uses no browser. Use a trusted local executable.

The fixture creates a fresh private pool, disables host idle feedback *only
there* to exercise the jobserver, and limits workload size. For each tool it
tries an authorized cap of 1, a cap of 2, and a native override of 1 in the
presence of a requested cap of 2. Each trial checks its own exit code,
request receipt, six completed inputs, and observed intervals.

- Cargo builds six independent local crates offline. Each build script sleeps
  500 ms inside its job slot, reports jobserver availability, and records its
  start and end. The intervals use a shared system wall clock. Ignore results
  across a wall-clock adjustment. A cap does not guarantee full utilization.
- Playwright records worker PIDs, configured concurrency and test-body
  intervals from the monotonic clock. A worker can have many browser children.
- The pool reports a task-family memory peak. It is a sampled backend metric,
  independent of the measured build scripts or test-body overlap.

These are correctness fixtures. The inserted waits make them unsuitable for
speed comparisons or inferring IDE responsiveness.

The last two runs use a barrier to launch separate clients together in the
same private server. Both request a cap of two. The report requires distinct
run IDs, a surviving server and overlapping intervals in the two terminal
receipts. `mixed.overlap_ms` measures the overlap between the two supervised
command lifetimes. The per-tool `intervals_ms` have different time origins and
must not be subtracted from each other.

## Two native development sessions

Use the [short command driver](checks.py) with Git and gofmt from PATH.
The two roots start together. One issues ten successive fixed-string Git
searches. The other formats ten Go files, one per call. The next operation
from a root waits for its previous result. Each trial receives a fresh
private copy of the same ten source files. The checks compare every search
result with an independently computed file list and every formatted byte
with the original formatted source. The recorded output includes byte
counts and verification results. It omits bodies, arguments and paths
outside the source fixture.

```sh
make setup
nice -n 8 python3 benchmarks/tools/checks.py --blocks 1 --output /tmp/ak-checks.jsonl
python3 benchmarks/tools/checks.py --report /tmp/ak-checks.jsonl
```

The benchmark checks all 20 terminal receipts on a managed path. Each
candidate start must use the attached protocol. A failed comparison or
command disqualifies the entire arm. An independent 1 ms probe runs until
the last return. No in-command markers are available. These results apply
to short, repeatedly launched tools with warm caches. They cannot establish
a build or browser speedup. Use `--strategies tune50,tune100,tune200,tune500`
with fresh blocks to calibrate stock scheduling and set `--tuned-sample-ms`
explicitly on a separate held-out run.

## Paired Cargo and Chromium workload

[The paired driver](pair.py) measures real tool processes with no inserted
workload delays. It is independent of the adapter correctness checks above.
Use an existing trusted Rust toolchain, a direct Playwright Test executable
and a compatible Chromium or headless-shell binary. The driver does not
install any of these tools. Build the local clients and optimized pool
first. Use a new raw filename on every run.

```sh
python3 benchmarks/tools/pair.py --ak bin/ak --pool-binary bin/ak-pool \
  --ripsaw bin/ripsaw --cargo /path/to/cargo \
  --playwright /path/to/node_modules/.bin/playwright --browser /path/to/chromium \
  --candidate-serve-flag=--ak-nice=8 --candidate-serve-flag=--ak-interactive=true \
  --tuned-sample-ms 200 --seed 777 --blocks 1 --output /tmp/ak-real.jsonl > /tmp/ak-real.json
python3 benchmarks/tools/pair.py --report /tmp/ak-real.jsonl
```

One block is a smoke check. For comparisons, freeze the configuration before
running multiple blocks, keep CPU priority and external load comparable,
and retain the whole raw file. `--report` also accepts gzip-compressed files.
The real-workload schema is `tools-pair-v2`. The reader still understands
the `tools-pair-v1` shared-directory pilot. Keep these files in a distinct
location such as `benchmarks/results/tools/`. The main synthetic report reader
expects different data.

Each arm begins with a new temporary home, Cargo target, workspace and
browser profile. The two clients share the same pool. Cargo and Playwright
have sibling working directories, keeping transient compiler files out
of recursive browser test discovery. Failure records use a small category
allowlist and discard the raw diagnostic. The worker clients are released
together. Every arm uses
the same native `cargo check --workspace --offline -j2` and Playwright
`--workers=2` controls. Cargo checks eight local crates, each declaring
96 record types and parsers. The driver verifies fresh, nonempty compiler
metadata artifacts for all eight. Six [browser tests](table.spec.cjs)
filter an in-memory list, select a result, and restore the full list. The
driver requires six passes with no retries, skips, unexpected or flaky
outcomes, and observations from both workers.

The default arms are direct, stock Ripsaw, tuned Ripsaw and the candidate.
Each managed arm uses a separate server in the same permission domain,
2 CPU units, 2 live slots, disk observation and session accounting.
Stock has host idle feedback and 50 ms samples. By default tuned uses
100 ms with the idle gate off. The example explicitly selects 200 ms,
the period chosen in the synthetic burst calibration. The candidate retains host idle feedback and 100 ms samples.
Use `--stock-sample-ms`, `--tuned-sample-ms`, `--candidate-sample-ms`,
`--cpus` and `--max-live` to reproduce a different fixed design. Both
managed tools receive separate session identities. Enabling support for
interactive requests does not tag either payload as interactive.
The `tune50,tune100,tune200,tune500` arms can calibrate periods on
separate blocks. Include an independently selected real-tool stock
control in the holdout if it differs from the synthetic choice.

The two run IDs come from the compiler's `option_env!` dependency records
and the Playwright worker observations. Both must match successful terminal
receipts from the same stable pool. Candidate history must contain only
the masked launch arguments. The report retains relative timings and
counters without task argv, directories, transcripts or request IDs.
Receipt overlap uses the server's wall clock, allowing a measured value of
zero. Client durations and complete batch time use an independent monotonic
clock. No time interval subtracts points in different clock domains.

The separate [probe](../probe.py) runs open-loop every 5 ms until the
last client returns. Full-window P95 includes launcher, queue, tool and
client-exit costs. It is a latency proxy. The driver does not estimate a
payload-only probe window without comparable entry markers for all arms.
Useful throughput counts two original commands per completed batch.
A failed arm retains its failures and receives no comparative ranking.
The [paired estimator and guardrails](../compare.md) use whole blocks, with
2,000 bootstrap resamples for intervals. Interpret a win over tuned stock
separately from any improvement over the strict stock setting.

### Reproducing the five-arm comparison

The calibrated stock control and the longer matched comparison used
200 ms. The `ak_default` arm preserves the common two-CPU and two-slot
limits while using the normal 100 ms sample and extension defaults.
The `alternate` arm uses the same binary with the earlier nice increment.
Set `CARGO_BIN`, `PLAYWRIGHT_BIN` and `CHROMIUM_BIN` to trusted executables.

```sh
nice -n 8 python3 benchmarks/tools/pair.py --ak bin/ak --ripsaw bin/ripsaw \
  --pool-binary bin/ak-pool --cargo "$CARGO_BIN" --playwright "$PLAYWRIGHT_BIN" \
  --browser "$CHROMIUM_BIN" --strategies direct,tuned,candidate,alternate,ak_default \
  --blocks 100 --seed 827019 --tuned-sample-ms 200 --candidate-sample-ms 200 \
  --alternate-sample-ms 100 --candidate-serve-flag=--ak-nice=0 \
  --candidate-serve-flag=--ak-interactive=true --alternate-serve-flag=--ak-nice=8 \
  --alternate-serve-flag=--ak-interactive=true --output /tmp/ak-five-arm.jsonl
```

The separate workspace calibration used 20 blocks with seed 729493.
The initial four-arm comparison used 30 blocks with seed 777127, a 100 ms
candidate with nice increment 8 and the 200 ms tuned stock control.
See [all historical results](../../docs/benchmarks/performance.md) before interpreting
a short run on another system.
