#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}"
here="$(cd "$(dirname "$0")" && pwd)"
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
[[ $(node --version) == v24.16.0 ]]
work=$(mktemp -d "$RUNNER_TEMP/paseo.XXXXXXXX")
mkdir -p "$work"/{source,seed,project,observer} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar x -C "$work/source"
cd "$work/source"
{
  echo "$revision"
  node -p 'process.versions'
  npm --version
  sha256sum package-lock.json LICENSE "$here/"{run.sh,control.mjs,observe.mjs,check.mjs,instrument.mjs}
  cd packages/server/src/server
  sha256sum -c <<'HASHES'
1fa595f9a29cccd55131f755511d84261b7511b73cacee78c0f85d7f48ff4223  daemon-worker.ts
9e5c67047c0b054cb2f58a0d273122cf056a392901a533103464b11353f9ae0b  daemon-worker-main.ts
65a490db0c6c8c145c164e9e868f053036f0526a40944b967a6e5de264cf0d1d  bootstrap.ts
c798fb74555989aae54c19f7a5b041b3d45f505c163f2657dc64145524aeac73  agent/create-agent/create.ts
9765ec23ef9fe220465af0fbceb2068094f21b40a7dab0a015ae1d54788628fc  agent/agent-manager.ts
3ddadec8c37a6cd813e3f3cdab1162eabc87cb4e5f556364054f28a67479d618  agent/agent-messages/internal/sqlite-store.ts
1b1b8ded1b142b7a9d89a876392499ea857a90af9ca60f687aa4c0b7e37daa84  schedule/service.ts
690a2e72ec4c8ee948d4757852acf3b860a0964febee024a21a7caa37652b22a  schedule/store.ts
e0183c9c7bba0809643dd0c56817eb241d79fdf6c0983320bc2437a15721e411  session/schedule/schedule-session.ts
HASHES
} | tee "$OUT/inputs.txt"
node "$here/check.mjs" | tee "$OUT/controls.json"
timeout 20m npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
timeout 10m npm run build:server-deps
cd packages/server
cp "$here/control.mjs" ./ak-control.mjs

trial() {
  local mode=$1
  sudo -n /usr/bin/unshare --net /bin/bash -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
  ' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$work/$mode" "PATH=$PATH" CI=true \
    /usr/bin/time -o "$OUT/$mode.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout --kill-after=10s 280s node ak-control.mjs "$mode" "$work/project" "$OUT/$mode.json" "$work/observer/observe.mjs"
}

trial seed
for mode in stock control native shadow; do cp -a "$work/seed" "$work/$mode"; done
trial stock
node "$here/check.mjs" "$OUT/stock.json"
node "$here/instrument.mjs"
sha256sum src/server/{ak-hit,bootstrap,schedule/{service,store},agent/{agent-manager,create-agent/create,agent-messages/internal/sqlite-store}}.ts >> "$OUT/inputs.txt"
trial control
node "$here/check.mjs" "$OUT/stock.json" "$OUT/control.json" | tee "$OUT/positive.json"
trial native
node "$here/check.mjs" "$OUT/stock.json" "$OUT/control.json" "$OUT/native.json"
sha256sum "$OUT/native.json" "$KERNEL_TGZ" >> "$OUT/inputs.txt"
(
  cd "$work/observer"
  printf '%s\n' '{"private":true,"type":"module"}' >package.json
  npm install --offline --ignore-scripts --no-fund --no-audit --no-save "$KERNEL_TGZ"
  cp "$here/observe.mjs" .
)
trial shadow
node "$here/check.mjs" "$OUT/stock.json" "$OUT/control.json" "$OUT/native.json" "$OUT/shadow.json" | tee "$OUT/verdict.json"
