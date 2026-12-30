#!/usr/bin/env bash
set -euo pipefail
work=$1
base=tests/cost/b6/p48
driver=tests/cost/b6/compare48

measure() {
  local side=$1 group=$2 path=$3 source=${4:-$3}
  awk -v arm="$side" -v category="$group" -v file="$path" -v bytes="$(wc -c < "$source")" '
    !/^[[:space:]]*($|\/\/|\/\*|\*|#[[:space:]!])/ {n++}
    END {printf "%s\t%s\t%s\t%d\t%d\t%d\n",arm,category,file,NR,n,bytes}
  ' "$source"
}

printf 'side\tcategory\tpath\tphysicalLines\tnonblankCodeLines\tbytes\n'
measure A production-addition upstream.patch "$OUT/upstream.patch"
measure A shared-runtime src/scheduler/scheduler.ts "$work/A/scheduler.ts"
measure A shared-manifest package.json "$work/A/package.json"
measure A binding "$base/native.mjs"
measure B binding "$driver/candidate.mjs"
measure B production-config "$driver/consumer.json"
measure B generated package-lock.json "$work/B/package-lock.json"
for source in packages/scheduler/scheduler.js packages/agentkernel/{node.js,index.d.ts}; do
  measure B shared-runtime "$source"
done
measure B shared-manifest package.json
for source in "$driver"/{run,cost}.sh .github/workflows/p48-compare.yml; do
  measure both staging "$source"
done
for source in "$base"/{inputs,record,judge,controls.test}.mjs "$driver"/{compare.mjs,pairing*.mjs,frozen.sha256}; do
  measure both verification "$source"
done
