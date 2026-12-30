#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}"
here=$(cd "$(dirname "$0")" && pwd)
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
work=$(mktemp -d "$RUNNER_TEMP/recipient.XXXXXXXX")
mkdir -p "$work"/{host,consumer} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar x -C "$work/host"
cd "$work/host"
{
  echo "$revision"
  node -p 'process.versions'
  npm --version
  sha256sum package-lock.json "$KERNEL_TGZ" "$here"/*.{mjs,ts,patch,sh} "$here"/plugin/*
  sha256sum -c <<'HASHES'
79d5aedce6aa0adc547336dc1bd34c5cc9308ba110fac7079ed97515ee573ad3  LICENSE
1fa595f9a29cccd55131f755511d84261b7511b73cacee78c0f85d7f48ff4223  packages/server/src/server/daemon-worker.ts
1c43f3a05f7b194e865c0ac852aad651d7d6b5a5ebd7e537356fccc544eee40b  packages/server/src/server/notifications/index.ts
28314a3204c4921f392210988a691a35d1c076075a13835f19bee0447821381f  packages/server/src/server/agent-attention-policy.ts
767f78999a544ca83f36a4e074ba20cd560f88ce4f8d834afad1bb9d688e1506  packages/server/src/server/plugins/notifications.ts
ccdb91c41d12beb6f00bb4bceec496f0d314cce36656c02d445421341f62702f  packages/server/src/server/websocket-server.ts
1ef4065b85dc3bd28c01789079c1b933685ac439fbaced43c7ad2ed30d2fcbeb  packages/server/src/server/session.ts
823735d39300ca4980cc601c42f2247c460004f2560bc36a543f930d4a90b424  packages/server/src/server/authorization/operation-permissions.ts
HASHES
} | tee "$OUT/inputs.txt"
node "$here/judge.mjs" | tee "$OUT/controls.json"
git apply --check "$here/notify.patch"
git apply --numstat "$here/notify.patch" > "$OUT/host.tsv"
timeout 20m npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
timeout 10m npm run build:server-deps

cd packages/server
cp "$here/live.mjs" .
trial() {
  local mode=$1 repeat=$2
  local dir="$work/$mode-$repeat"
  mkdir -p "$dir/home" "$dir/project"
  cp -R "$here/plugin" "$dir/plugin"
  sudo -n /usr/bin/unshare --net /bin/bash -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
  ' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$dir/home" "PATH=$PATH" CI=true GITHUB_ACTIONS=true \
    /usr/bin/time -o "$OUT/$mode-$repeat.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout --kill-after=8s 100s node live.mjs "$mode" "$dir/plugin" "$dir/project" "$OUT/$mode-$repeat.json"
}
for i in 1 2 3; do trial original "$i"; done
(
  cd "$work/consumer"
  printf '%s\n' '{"private":true,"type":"module"}' >package.json
  npm install --offline --ignore-scripts --no-fund --no-audit --no-save "$KERNEL_TGZ"
)
mkdir -p node_modules
ln -s "$work/consumer/node_modules/agentkernel-scheduler" node_modules/agentkernel-scheduler
(cd "$work/host" && git apply "$here/notify.patch")
cp "$here/recipient.ts" src/server/ak-notifications.ts
cp "$here/recipient.test.mjs" .
node --import tsx --test recipient.test.mjs | tee "$OUT/recipient.tap"
sha256sum src/server/{ak-notifications,notifications/index}.ts > "$OUT/candidate.txt"
for i in 1 2 3; do
  trial disabled "$i"
  trial shadow "$i"
  trial managed "$i"
done
node "$here/observe.mjs"
sha256sum src/server/{agent-attention-policy,ak-notifications,plugins/notifications}.ts > "$OUT/observer.txt"
for i in 1 2 3; do trial switch "$i"; done
node "$here/judge.mjs" "$OUT" | tee "$OUT/verdict.json"
