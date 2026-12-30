#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]
: "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}" "${RUNNER_TEMP:?}"
here="$(cd "$(dirname "$0")" && pwd)"
sha=d162d2b47b5fcc405cb5aea78ade8af5dca27faf
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$sha" ]]
[[ $(node --version) == v26.15.1 ]]
work=$(mktemp -d "$RUNNER_TEMP/t3.XXXXXXXX")
mkdir -p "$work/host" "$work/tools" "$OUT"
git -C "$HOST_SRC" archive "$sha" | tar -x -C "$work/host"
cd "$work/host"
src="$PWD/apps/server/src/orchestration-v2"
testfile=Orchestrator.control-reads.test.ts
case_name="ending a wait on or stopping a subagent does not read old records"
{
  echo "$sha"
  node --version
  npm --version
  sha256sum pnpm-lock.yaml pnpm-workspace.yaml LICENSE "$here/"{judge,instrument,observer}.mjs "$here/run.sh"
  echo "0449b8512d9ab576b0cc63ee1d8525d39edf75c9b2fa8f0b4cb6891854719114  $src/Orchestrator.ts" | sha256sum -c
  echo "e8d1d7f0ecfe7d5484d501d4ad75c614c9d342a4c20a65d7e059c695c33b9fb2  $src/$testfile" | sha256sum -c
} | tee "$OUT/t3-inputs.txt"
node "$here/judge.mjs" | tee "$OUT/t3-controls.json"

(cd "$work/tools" && npm install --no-audit --no-fund --ignore-scripts --no-save pnpm@12.26.0)
export PATH="$work/tools/node_modules/.bin:$PATH"
[[ $(pnpm --version) == 12.26.0 ]]
pnpm --version >> "$OUT/t3-inputs.txt"
timeout 20m pnpm install --frozen-lockfile --ignore-scripts --filter=t3... \
  --filter=@t3tools/monorepo --filter=@t3tools/scripts '--filter=!@t3tools/web'
cd apps/server

check_host() {
  local trial=$1
  local home="$work/home-$trial"
  mkdir "$home"
  env -i PATH="$PATH" HOME="$home" CI=true AK_TRACE="$OUT/t3-$trial.json" \
    /usr/bin/time -o "$OUT/t3-$trial.time" -f 'seconds=%e maxRSSKiB=%M status=%x' \
    timeout 300s ./node_modules/.bin/vp test run "src/orchestration-v2/$testfile" \
    -t "$case_name" --reporter=json --outputFile="$work/$trial.json"
  jq -e --arg name "$case_name" '
    [.testResults[].assertionResults[] | select(.title == $name) | .status] == ["passed"]
  ' "$work/$trial.json"
}

check_host stock
(cd "$src" && node "$here/instrument.mjs" native)
check_host native
node "$here/judge.mjs" "$OUT/t3-native.json"
sha256sum "$OUT/t3-native.json" "$src/Orchestrator.ts" "$src/$testfile" >> "$OUT/t3-inputs.txt"
sha256sum "$KERNEL_TGZ" >> "$OUT/t3-inputs.txt"
mkdir "$work/ak-consumer"
(
  cd "$work/ak-consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$KERNEL_TGZ"
  cp "$here/observer.mjs" .
)
mv "$work/ak-consumer" "$src/"
(cd "$src" && node "$here/instrument.mjs" shadow)
sha256sum "$src/Orchestrator.ts" "$src/$testfile" >> "$OUT/t3-inputs.txt"
check_host shadow
node "$here/judge.mjs" "$OUT/t3-native.json" "$OUT/t3-shadow.json" | tee "$OUT/t3-verdict.json"
