#!/usr/bin/env bash
set -euo pipefail
work=$1
out=$2
base=tests/cost/b6/p59
driver=tests/cost/b6/compare59
common=tests/cost/b6/compare48
measure() {
  local arm=$1 group=$2 label=$3 file=${4:-$3}
  awk -v arm="$arm" -v category="$group" -v name="$label" -v bytes="$(wc -c < "$file")" '
    !/^[[:space:]]*($|\/\/|\/\*|\*|#[[:space:]!])/ {n++}
    END {printf "%s\t%s\t%s\t%d\t%d\t%d\n",arm,category,name,NR,n+0,bytes}
  ' "$file"
}

printf 'side\tcategory\tpath\tphysicalLines\tnonblankCodeLines\tbytes\n'
measure A host "$base/mailbox.mjs"
measure B host "$driver/candidate.mjs"
measure B host "$common/consumer.json"
measure B generated package-lock.json "$work/B/package-lock.json"
for file in packages/workspace/maildir.js packages/agentkernel/maildir.d.ts; do
  measure B dedicated "$file"
done
awk '/^    "\.\/maildir":/{inside=1} inside {print} /^    },?$/ {inside=0}' package.json > "$out/entry.txt"
test -s "$out/entry.txt"
measure B dedicated 'package.json#/exports/maildir' "$out/entry.txt"
measure B manifest-inventory package.json
for file in packages/core/{graph,wire}.js; do
  measure B existing-runtime "$file"
done
measure both shared-instrumentation "$base/dispatch.mjs"
measure both shared-recipient "$base/reader.mjs"
for file in "$base"/{judge,controls.test,observe}.mjs "$base/workload.json" \
  "$driver"/{compare,compare.test,observe-pair}.mjs "$driver/frozen.sha256" "$common"/pairing*.mjs; do
  measure both verification "$file"
done
for file in "$driver"/{run,cost}.sh .github/workflows/p59-compare.yml; do
  measure both staging "$file"
done
for file in "$base/README.md" "$driver/README.md" docs/api/maildir.md; do
  measure both documentation "$file"
done
