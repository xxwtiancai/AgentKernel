# Rejected background launch delay

The [8 ms experiment](spacing.patch) changes only the first extra
background grant held back by the host-idle check. It uses a timer in the
same event loop. The deadline is measured from the initial grant, and
submission, cancellation, priority and pressure changes can still be
handled while it is pending. An inspection cannot start the timer.
Neither application work nor scheduled arrival offsets change.

This is a historical experiment. **The released server has no `--ak-gap`
flag.** Its evidence is retained because it missed the direct throughput
threshold and the foreground intervals against the immediate arm included
zero. Read the [full results](../../docs/benchmarks/performance.md) or recompute
the [80 paired blocks](../results/spacing-study-darwin-arm64.jsonl.gz).
The existing report reader can inspect the trace without any patch.

To inspect or rerun the implementation, use a clean disposable worktree
based on commit [`dc891ccce`](https://github.com/xxwtiancai/AgentKernel/commit/dc891ccce3a81e4c04639460d123aea373208f0f). Set `PATCH` to the absolute path of this
directory's `spacing.patch` in the current checkout. It is a zero-context
diff for the pinned recipe and the measurement script. Use only that
revision. Nothing installs a global service.

```sh
git apply --check --unidiff-zero "$PATCH"
git apply --unidiff-zero "$PATCH"
make setup VERSION=v0.2.0-rc.2 POOL_TEST_FLAGS=--race
AK_TEST_POOL="$PWD/bin/ak-pool" make integration
nice -n 8 python3 bench/compare.py --ak bin/ak --ripsaw bin/ripsaw \
  --pool-binary bin/ak-pool --cases mixed --blocks 80 --seed 889073 \
  --strategies direct,tuned,candidate,alternate --tuned-sample-ms 200 \
  --candidate-sample-ms 200 --alternate-sample-ms 200 \
  --candidate-host-idle=true --interactive \
  --candidate-serve-flag=--ak-nice=0 --candidate-serve-flag=--ak-interactive=true \
  --candidate-serve-flag=--ak-gap=8ms \
  --alternate-serve-flag=--ak-nice=0 --alternate-serve-flag=--ak-interactive=true \
  --alternate-serve-flag=--ak-gap=0ms --output /tmp/ak-gap.jsonl
```
