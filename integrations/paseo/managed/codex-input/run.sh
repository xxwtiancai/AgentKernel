#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${HOST_SRC:?}" "${OUT:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
work=$(mktemp -d "$RUNNER_TEMP/paseo-input.XXXXXXXX")
mkdir -p "$work"/{source,clients} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar x -C "$work/source"
cd "$work/source"
{
  echo "$revision"
  node -p 'process.versions'
  npm --version
  sha256sum package-lock.json LICENSE "$here/"{run.sh,control.mjs,judge.mjs,instrument.mjs,forward.patch} "$here/../receipts/bridge.mjs"
  sha256sum -c <<'HASHES'
21e3358f1c95330933546eb4f304f28124319c5c18cd122e0966c4e78fb3babc  packages/client/src/daemon-client-core.ts
1fa595f9a29cccd55131f755511d84261b7511b73cacee78c0f85d7f48ff4223  packages/server/src/server/daemon-worker.ts
1ef4065b85dc3bd28c01789079c1b933685ac439fbaced43c7ad2ed30d2fcbeb  packages/server/src/server/session.ts
ccdb91c41d12beb6f00bb4bceec496f0d314cce36656c02d445421341f62702f  packages/server/src/server/websocket-server.ts
9765ec23ef9fe220465af0fbceb2068094f21b40a7dab0a015ae1d54788628fc  packages/server/src/server/agent/agent-manager.ts
9c75f05eef8eb08ab83619173da1773b03418003231c745d699626b427be035a  packages/server/src/server/agent/providers/codex-app-server-agent.ts
770bccb4a6346364ae430762663fadcd2fb6e4b453ee8f9508a3668a75c4f149  packages/server/src/server/agent/providers/codex/app-server-transport.ts
HASHES
} | tee "$OUT/inputs.txt"
node "$here/judge.mjs" | tee "$OUT/controls.json"
timeout 20m npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
timeout 10m npm run build:server-deps
(
  cd "$work/clients"
  npm install --no-audit --no-fund --ignore-scripts --no-save @openai/codex@0.180.0
)
export PATH="$work/clients/node_modules/.bin:$PATH"
codex --version | tee "$OUT/client.txt"
grep -Fq '0.180.0' "$OUT/client.txt"
sha256sum "$work/clients/node_modules/.package-lock.json" >> "$OUT/inputs.txt"
cd packages/server
cp "$here/control.mjs" ./ak-input.mjs
node "$here/instrument.mjs"
sha256sum src/server/{websocket-server,agent/providers/codex/app-server-transport}.ts >> "$OUT/inputs.txt"

trial() {
  local side=$1
  mkdir -p "$work/$side/.codex"
  cat > "$work/$side/.codex/config.toml" <<'TOML'
model_provider = "offline"
[model_providers.offline]
name = "Offline input check"
base_url = "http://127.0.0.1:11435/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
TOML
  sudo -n /usr/bin/unshare --net /bin/bash -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
  ' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$work/$side" "PATH=$PATH" CI=true \
    /usr/bin/time -o "$OUT/$side.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout --kill-after=10s 160s node ak-input.mjs "$OUT/$side.json" "$here/../receipts/bridge.mjs"
}

failure=0
trial native || failure=1
node "$here/judge.mjs" "$OUT/native.json" || failure=1
sha256sum "$OUT/native.json" >> "$OUT/inputs.txt"
(cd "$work/source" && git apply --check "$here/forward.patch" && git apply "$here/forward.patch")
sha256sum src/server/agent/providers/codex-app-server-agent.ts >> "$OUT/inputs.txt"
trial forwarded || failure=1
node "$here/judge.mjs" "$OUT/native.json" "$OUT/forwarded.json" | tee "$OUT/verdict.json"
exit "$failure"
