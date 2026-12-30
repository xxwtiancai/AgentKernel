#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${OUT:?}" "${KERNEL_TGZ:?}"
here=$(cd "$(dirname "$0")" && pwd)
revision=8a238481be32889e88b0c8c1abe4bb4049069fea
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
[[ $(node --version) == v24.16.0 ]]
work=$(mktemp -d "$RUNNER_TEMP/orca-runtime.XXXXXXXX")
mkdir -p "$work"/{host,tools,consumer,data} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar -x -C "$work/host"
cd "$work/host"
{
  echo "$revision"
  node --version
  npm --version
  sha256sum pnpm-lock.yaml package.json LICENSE "$here"/{grade.mjs,run.sh,service.test.ts}
  sha256sum src/main/runtime/{orca-runtime,rpc/dispatcher,rpc/methods/orchestration/access/run-access-rules}.ts
  echo "e147d0213155514169426fed74bb0209d5e4a067e113a964be2e105277a0b25a  src/main/runtime/rpc/methods/orchestration/runs/dispatch-methods.ts" | sha256sum -c -
  echo "9757118ffe1127b93a66021993f83cda864858b6a7ebbf72ff8221561ee80e02  src/main/runtime/rpc/methods/orchestration/messaging/message-methods.ts" | sha256sum -c -
} | tee "$OUT/sources.txt"
node "$here/grade.mjs" | tee "$OUT/controls.json"

(
  cd "$work/tools"
  npm install --ignore-scripts --no-audit --no-fund --no-save pnpm@12.18.0
)
export PATH="$work/tools/node_modules/.bin:$PATH"
[[ $(pnpm --version) == 12.18.0 ]]
pnpm --version >> "$OUT/sources.txt"
timeout 20m pnpm install --frozen-lockfile --ignore-scripts --filter 'orca...'
timeout 10m node config/scripts/workspace-package-build/build-workspace-packages.mjs
testfile=src/main/runtime/agentkernel-g6a.test.ts
test ! -e "$testfile"
cp "$here/service.test.ts" "$testfile"

run_trace() {
  local mode="$1"
  mkdir -p "$work/home-$mode"
  env -i HOME="$work/home-$mode" PATH="$PATH" CI=true ORCA_VITEST_ISOLATE_EVERY_FILE=1 \
    AK_CONSUMER="$work/consumer" AK_MODE="$mode" AK_DATA="$work/data" AK_OUT="$OUT" \
    /usr/bin/time -o "$OUT/$mode.time" -f 'seconds=%e maxRSSKiB=%M status=%x' \
    timeout 300s ./node_modules/.bin/vitest run --config config/vitest.config.ts \
      --maxWorkers=1 --reporter=verbose "$testfile"
  test -s "$OUT/$mode.json"
}
run_trace native
node "$here/grade.mjs" "$OUT/native.json" | tee "$OUT/native-verdict.json"
sha256sum "$work/data/seed.db" "$OUT/native.json" "$KERNEL_TGZ" >> "$OUT/sources.txt"
(
  cd "$work/consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --no-audit --no-fund --ignore-scripts --no-save "$KERNEL_TGZ"
)
run_trace shadow
node "$here/grade.mjs" "$OUT/native.json" "$OUT/shadow.json" | tee "$OUT/verdict.json"
