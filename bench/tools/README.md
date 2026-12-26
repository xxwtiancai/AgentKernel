# Verify actual tool concurrency

This fixture requires two existing tools, stable Cargo 1.90+ and a stable
1.x Playwright Test installation from 1.56. The CLI must resolve to
`@playwright/test/cli.js`. Go, Node, Python and the native linker must work in
the current environment. The fixture does not install packages or browsers.

```sh
make setup
python3 bench/tools/verify.py --ak bin/ak --ripsaw bin/ripsaw \
  --playwright /path/to/node_modules/.bin/playwright --cargo /path/to/cargo
```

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
