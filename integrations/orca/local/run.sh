#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${OUT:?}" "${KERNEL_TGZ:?}"
here=$(cd "$(dirname "$0")" && pwd)
revision=8a238481be32889e88b0c8c1abe4bb4049069fea
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
work=$(mktemp -d "$RUNNER_TEMP/orca-local.XXXXXXXX")
mkdir -p "$work"/{host,consumer,data,tools} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar -x -C "$work/host"
cd "$work/host"
db=src/main/runtime/orchestration/db
messaging=src/main/runtime/rpc/methods/orchestration/messaging
testfile=src/main/runtime/agentkernel-or08.test.ts
{
  echo "$revision"
  node --version
  npm --version
  sha256sum package.json pnpm-lock.yaml "$KERNEL_TGZ" "$here"/*.{mjs,ts,sh,patch}
  sha256sum -c <<HASHES
ff1b611f80580d49f4b97e93a97b24eb050b0671b26b8afe16341fab699112f3  LICENSE
655e80b5a86b20dcf0bdbcb2d1d0db690065a51583867a0ebb3c0292ac50bd2a  $db/messages/role-mailbox-delivery.ts
4b425f9aad0d765bdc47548112d7efd104abf8c1e04bf6b947bd622a8872df40  $db/messages/role-mailbox-filtered-selection.ts
bac7f487822311292bbf450b7067dc674040d3cc2e4fe37324bb0890dad2e045  $db/messages/mailbox-consumer.ts
e6471cb9b9bb86cfce45e24012679f14cf464a206b2a0c3e7f0c6b4ba38fc186  $db/runs/run-binding.ts
aea29db6fb85b02ea24904484c7939a957a3863b9f4d5a8c65b3a279efded6e6  $messaging/check-methods.ts
19ca4e72dcdd3b1d19eb98f4a4f93d7b3568291dc178bf1a20f3fe1690bed640  $messaging/check-run.ts
0f35d3f8a898e1fdd85ca5465f04e4438c96df4a5de1656087ba2eca3733a056  $messaging/check-mail-reconciliation.ts
HASHES
} | tee "$OUT/sources.txt"
git apply --check "$here/mailbox.patch"
node "$here/grade.mjs" | tee "$OUT/controls.json"
(
  cd "$work/tools"
  npm install --no-audit --no-fund --ignore-scripts --no-save pnpm@12.18.0
)
export PATH="$work/tools/node_modules/.bin:$PATH"
[[ $(pnpm --version) == 12.18.0 ]]
pnpm --version >> "$OUT/sources.txt"
timeout 20m pnpm install --frozen-lockfile --ignore-scripts --filter 'orca...'
timeout 10m node config/scripts/workspace-package-build/build-workspace-packages.mjs
./node_modules/.bin/esbuild "$db/orchestration-db.ts" --bundle --conditions=orca-source \
  --platform=node --format=cjs --target=node24 --outfile="$work/data/original.cjs" --metafile="$OUT/old-reader.json"
sha256sum "$work/data/original.cjs" >> "$OUT/sources.txt"
cp "$here/stale-reader.mjs" "$work/data/"
test ! -e "$testfile"
test ! -e "$db/messages/agentkernel-mail.ts"
cp "$here/service.test.ts" "$testfile"
cp "$here/mailbox.ts" "$db/messages/agentkernel-mail.ts"
run_trace() {
  local mode=$1
  mkdir "$work/home-$mode"
  env -i HOME="$work/home-$mode" PATH="$PATH" CI=true ORCA_VITEST_ISOLATE_EVERY_FILE=1 \
    AK_MODE="$mode" AK_DATA="$work/data" AK_CONSUMER="$work/consumer" AK_OUT="$OUT" \
    /usr/bin/time -o "$OUT/$mode.time" -f 'seconds=%e maxRSSKiB=%M status=%x' \
    timeout -k 5s 300s ./node_modules/.bin/vitest run --config config/vitest.config.ts \
      --maxWorkers=1 --reporter=verbose "$testfile" | tee "$OUT/$mode.log"
  test -s "$OUT/$mode.json"
  node "$here/grade.mjs" "$mode" "$OUT/$mode.json" "${2:-}" | tee "$OUT/$mode-verdict.json"
}
run_trace native
sha256sum "$work/data/seed.db" "$OUT/native.json" >> "$OUT/sources.txt"
(
  cd "$work/consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-fund --no-audit --no-save "$KERNEL_TGZ"
)
git apply "$here/mailbox.patch"
sha256sum "$db/messages/"{role-mailbox-delivery,agentkernel-mail}.ts >> "$OUT/sources.txt"
for mode in off shadow managed fifo; do
  run_trace "$mode" "$OUT/native.json"
done
git apply --check -R "$here/mailbox.patch"
git apply -R "$here/mailbox.patch"
cmp "$db/messages/role-mailbox-delivery.ts" "$HOST_SRC/$db/messages/role-mailbox-delivery.ts"
sha256sum "$db/messages/role-mailbox-delivery.ts" >> "$OUT/sources.txt"
