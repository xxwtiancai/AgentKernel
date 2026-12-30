#!/bin/sh
# Run policies serially. A fresh directory prevents merging failed runs.
set -eu
export AK_BENCH_PROGRESS=1
blocks=${1:?expected block count}
out=${2:?expected new output directory}
python=${PYTHON:-python3}
mkdir "$out"
{
    git rev-parse HEAD 2>/dev/null || echo "source archive"
    "${GO:-go}" version
    "$python" --version
    ./bin/ak version
    ./bin/ripsaw version
} > "$out/versions.txt"

measure() {
    name=$1 cases=$2 arms=$3 tuned=$4 seed=$5
    echo "Running $name ($cases), $blocks paired blocks" >&2
    raw="$out/$name.jsonl"
    report="$out/$name.json"
    nice -n 8 "$python" benchmarks/compare.py --ak bin/ak --ripsaw bin/ripsaw \
        --pool-binary bin/ak-pool --candidate-host-idle=true \
        --stock-sample-ms 50 --candidate-sample-ms 100 --tuned-sample-ms "$tuned" \
        --cases "$cases" --strategies "$arms" --blocks "$blocks" --seed "$seed" \
        --interactive --candidate-serve-flag=--ak-interactive=true \
        --candidate-serve-flag=--ak-nice=8 --output "$raw" > "$report"
    "$python" benchmarks/compare.py --report "$raw" > "$out/recomputed"
    cmp "$out/recomputed" "$report"
    rm "$out/recomputed"
}

measure core mixed,fanout,wait,locks direct,stock,tuned,tune100,candidate 200 27021
measure stream stream direct,stock,tuned,tune100,candidate 500 27022
measure interact interact direct,stock,tuned,tuned_fg,candidate 200 27023
echo "Running Git and gofmt, $blocks paired blocks" >&2
nice -n 8 "$python" benchmarks/tools/checks.py --tuned-sample-ms 500 --blocks "$blocks" --output "$out/checks.jsonl" > "$out/checks.json"
"$python" benchmarks/tools/checks.py --report "$out/checks.jsonl" > "$out/recomputed"
cmp "$out/recomputed" "$out/checks.json"
rm "$out/recomputed"
"$python" benchmarks/summary.py "$out/core.json" "$out/stream.json" "$out/interact.json" "$out/checks.json" > "$out/summary.md"
cat "$out/summary.md"
