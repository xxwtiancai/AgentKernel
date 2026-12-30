#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}"
here=$(cd "$(dirname "$0")" && pwd)
shared=$here/../managed
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
work=$(mktemp -d "$RUNNER_TEMP/adoption.XXXXXXXX")
mkdir -p "$work"/{host,consumer} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar x -C "$work/host"
cd "$work/host"
{
  echo "$revision"
  node -p 'process.versions'
  npm --version
  sha256sum package-lock.json "$here"/*.{sh,mjs} "$shared"/review/{package.sh,attach-gateway.mjs} \
    "$shared"/receipts/groups.patch "$shared"/live/prepare.mjs "$KERNEL_TGZ"
  sha256sum -c <<'HASHES'
79d5aedce6aa0adc547336dc1bd34c5cc9308ba110fac7079ed97515ee573ad3  LICENSE
1fa595f9a29cccd55131f755511d84261b7511b73cacee78c0f85d7f48ff4223  packages/server/src/server/daemon-worker.ts
ccdb91c41d12beb6f00bb4bceec496f0d314cce36656c02d445421341f62702f  packages/server/src/server/websocket-server.ts
1ef4065b85dc3bd28c01789079c1b933685ac439fbaced43c7ad2ed30d2fcbeb  packages/server/src/server/session.ts
aaa02e9e993d4792faa6e8d54b298e53e0a28793250ca0c0d54f530ef3d2e98d  packages/server/src/server/agent/agent-messages/delivery.ts
3ddadec8c37a6cd813e3f3cdab1162eabc87cb4e5f556364054f28a67479d618  packages/server/src/server/agent/agent-messages/internal/sqlite-store.ts
HASHES
} | tee "$OUT/inputs.txt"
node "$here/judge.mjs" | tee "$OUT/controls.json"
git apply --check "$shared/receipts/groups.patch"
git apply "$shared/receipts/groups.patch"
(
  cd "$work/consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$KERNEL_TGZ"
)
mkdir "$work/client"
(
  cd "$work/client"
  npm install --no-audit --no-fund --ignore-scripts --no-save @openai/codex@0.180.0
)
export PATH="$work/client/node_modules/.bin:$PATH"
codex --version | tee "$OUT/client.txt"
grep -Fq '0.180.0' "$OUT/client.txt"
timeout 20m npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
timeout 10m npm run build:server-deps
cd packages/server
mkdir -p node_modules managed adoption
ln -s "$work/consumer/node_modules/agentkernel-scheduler" node_modules/agentkernel-scheduler
bash "$shared/review/package.sh" "$work/consumer/node_modules" "$OUT"
echo "59aedc36d6018498acea5c6891753ded78fbbf23176b5be5f0ac516fcb0f89b6  $OUT/ak-review-0.2.0-g5.39.tar.gz" | sha256sum -c
tar xzf "$OUT/ak-review-0.2.0-g5.39.tar.gz" -C managed
cp "$here"/*.mjs "$shared/live/prepare.mjs" adoption/
node "$shared/review/attach-gateway.mjs"
node adoption/attach.mjs
sha256sum src/server/{session,websocket-server,agent/agent-messages/delivery}.ts > "$OUT/integration.txt"

function isolated() {
  local home=$1
  shift
  mkdir -p "$home/.codex"
  sudo -n /usr/bin/unshare --net /bin/bash -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
  ' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$home" "PATH=$PATH" CI=true GITHUB_ACTIONS=true "$@"
}
isolated "$work/check" timeout -k 5s 90s node --test adoption/adopt.test.mjs | tee "$OUT/contract.tap"
for trial in normal crash-1 crash-2 crash-3; do
  dest="$OUT/$trial"
  mkdir "$dest"
  isolated "$work/$trial" /usr/bin/time -o "$dest/case.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout -k 8s 240s node adoption/live.mjs "$dest" "$trial"
done
node "$here/judge.mjs" "$OUT" | tee "$OUT/verdict.json"
