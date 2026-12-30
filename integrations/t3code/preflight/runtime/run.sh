#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]
: "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
sha=d162d2b47b5fcc405cb5aea78ade8af5dca27faf
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$sha" ]]
[[ $(node --version) == v26.15.1 ]]
work=$(mktemp -d "$RUNNER_TEMP/t3-runtime.XXXXXXXX")
mkdir -p "$work/host" "$work/tools" "$OUT"
git -C "$HOST_SRC" archive "$sha" | tar -x -C "$work/host"
cd "$work/host"
src="$PWD/apps/server/src/orchestration-v2"
allocator="$PWD/packages/provider-core/src/server/IdAllocator.ts"
case_name="a queued edit's cleanup keeps a file earlier history still shows, with no fork"
{
  echo "$sha"
  node --version
  npm --version
  sha256sum pnpm-lock.yaml pnpm-workspace.yaml LICENSE "$here/"{judge,instrument,observer}.mjs "$here/run.sh"
  sha256sum -c <<'DIGESTS'
90129a885667899488ff58f1829b23e51364ed233850b009d3d658c1c5595f19  apps/server/src/orchestration-v2/runtimeLayer.test.ts
9037fb98177669eef8a9db555ca6605f0ac20e1bedcd979e435d4fe51ffcaae3  apps/server/src/orchestration-v2/EffectWorker.ts
5bd1cef2127fe41d04fac706908dc2f10dfbb1cc49d561a6f72175a476703ff7  apps/server/src/orchestration-v2/EffectOutbox.ts
9fe5b5f653c524b0e8cc3d76340546341bceaec898e3641d102ab3b53a5be93c  apps/server/src/orchestration-v2/ResourceCleanupService.ts
79363389e8ce49bb780b43657b09f608af8bb351bb53eb9c6da743375b9ce1eb  apps/server/src/attachmentStore.ts
67ecf6599e903959d963e0088f660eae83e639fb554b8f6f0493a324cc3cde5f  packages/provider-core/src/server/IdAllocator.ts
DIGESTS
} | tee "$OUT/inputs.txt"
node "$here/judge.mjs" | tee "$OUT/controls.json"

(cd "$work/tools" && npm install --no-audit --no-fund --ignore-scripts --no-save pnpm@12.26.0)
export PATH="$work/tools/node_modules/.bin:$PATH"
[[ $(pnpm --version) == 12.26.0 ]]
pnpm --version >> "$OUT/inputs.txt"
timeout 20m pnpm install --frozen-lockfile --ignore-scripts --filter=t3... \
  --filter=@t3tools/monorepo --filter=@t3tools/scripts '--filter=!@t3tools/web'
cd apps/server

run_case() {
  local trial=$1
  local home="$work/home-$trial"
  mkdir "$home"
  env -i PATH="$PATH" HOME="$home" CI=true AK_TRACE="$OUT/$trial.json" \
    /usr/bin/time -o "$OUT/$trial.time" -f 'seconds=%e maxRSSKiB=%M status=%x' \
    timeout 300s ./node_modules/.bin/vp test run src/orchestration-v2/runtimeLayer.test.ts \
    -t "$case_name" --reporter=json --outputFile="$work/$trial.json" || {
      if [[ -s "$work/$trial.json" ]]; then
        jq -r '.testResults[] | .message, (.assertionResults[] | select(.status == "failed") | .failureMessages[])' "$work/$trial.json" | head -c 6000
      fi
      return 1
    }
  jq -e --arg name "$case_name" '
    [.testResults[].assertionResults[] | select(.title == $name) | .status] == ["passed"]
  ' "$work/$trial.json"
}

run_case stock
(cd "$src" && node "$here/instrument.mjs" native)
run_case native
node "$here/judge.mjs" "$OUT/native.json"
sha256sum "$OUT/native.json" "$src/"{runtimeLayer.test,EffectWorker}.ts "$src/../attachmentStore.ts" \
  "$allocator" "$KERNEL_TGZ" >> "$OUT/inputs.txt"
mkdir "$work/ak-consumer"
(
  cd "$work/ak-consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$KERNEL_TGZ"
  cp "$here/observer.mjs" .
)
mv "$work/ak-consumer" "$src/"
(cd "$src" && node "$here/instrument.mjs" shadow)
sha256sum "$src/runtimeLayer.test.ts" >> "$OUT/inputs.txt"
run_case shadow
node "$here/judge.mjs" "$OUT/native.json" "$OUT/shadow.json" | tee "$OUT/verdict.json"
