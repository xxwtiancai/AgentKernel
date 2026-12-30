#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${HOST_SRC:?}" "${OUT:?}" "${KERNEL_TGZ:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
host=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$host" ]]
work=$(mktemp -d "$RUNNER_TEMP/tool.XXXXXXXX")
mkdir -p "$work"/{host,consumer,clients,home/.codex} "$OUT"
git -C "$HOST_SRC" archive "$host" | tar x -C "$work/host"
node --test "$here/meter.test.mjs" | tee "$OUT/meter.tap"
node "$here/judge.mjs" | tee "$OUT/controls.json"
for observed in "$here"/../../../../docs/architecture/coordination/evidence/v2/c3e6803/paseo/trial-*/observed.json; do
  node "$here/judge.mjs" "$observed" >> "$OUT/previous-replay.txt"
done
node --check "$here/control.mjs"
cd "$work/host"
{
  echo "$host"
  node -p 'process.versions'
  sha256sum package-lock.json LICENSE "$KERNEL_TGZ" "$here"/*.{mjs,sh} "$here/../reports.mjs" "$here/../receipts/bridge.mjs" "$here"/../review/*
  sha256sum -c <<'HASHES'
9c75f05eef8eb08ab83619173da1773b03418003231c745d699626b427be035a  packages/server/src/server/agent/providers/codex-app-server-agent.ts
770bccb4a6346364ae430762663fadcd2fb6e4b453ee8f9508a3668a75c4f149  packages/server/src/server/agent/providers/codex/app-server-transport.ts
ccdb91c41d12beb6f00bb4bceec496f0d314cce36656c02d445421341f62702f  packages/server/src/server/websocket-server.ts
1ef4065b85dc3bd28c01789079c1b933685ac439fbaced43c7ad2ed30d2fcbeb  packages/server/src/server/session.ts
aaa02e9e993d4792faa6e8d54b298e53e0a28793250ca0c0d54f530ef3d2e98d  packages/server/src/server/agent/agent-messages/delivery.ts
HASHES
} | tee "$OUT/tools.txt"
git apply --check "$here/../codex-input/forward.patch"
git apply "$here/../codex-input/forward.patch"
git apply --check "$here/../receipts/groups.patch"
git apply "$here/../receipts/groups.patch"
sha256sum "$here/../receipts/groups.patch" packages/server/src/server/agent/agent-messages/delivery.ts >> "$OUT/tools.txt"
(
  cd "$work/consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$KERNEL_TGZ"
)
(
  cd "$work/clients"
  npm install --no-audit --no-fund --ignore-scripts --no-save @openai/codex@0.180.0
)
export PATH="$work/clients/node_modules/.bin:$PATH"
codex --version | tee "$OUT/client.txt"
grep -Fq '0.180.0' "$OUT/client.txt"
npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
npm run build:server-deps
cd packages/server
mkdir -p node_modules managed/receipts
ln -s "$work/consumer/node_modules/agentkernel-scheduler" node_modules/agentkernel-scheduler
cp "$here/../reports.mjs" managed/
cp "$here/../receipts/bridge.mjs" managed/receipts/
bash "$here/../review/package.sh" "$work/consumer/node_modules" "$OUT"
tar xzf "$OUT/ak-review-0.2.0-g3.14.tar.gz" -C managed
mkdir -p managed/tests/server/review
cp "$here/../review/recover.mjs" managed/tests/server/review/
ln -s ../../../review/server/review/channel.mjs managed/tests/server/review/channel.mjs
cp "$here/control.mjs" ak-control.mjs
cp "$here/../live/prepare.mjs" .
cp "$here/meter.mjs" .
node "$here/../codex-input/instrument.mjs"
node "$here/attach.mjs"
sha256sum src/server/{session,websocket-server,agent/agent-messages/delivery,agent/providers/codex-app-server-agent,agent/providers/codex/app-server-transport}.ts >> "$OUT/tools.txt"
cat >"$work/home/.codex/config.toml" <<'TOML'
model_provider = "ak_local"
model = "qwen3:4b-instruct-2507-q4_K_M"
model_context_window = 32768
sandbox_mode = "read-only"
[model_providers.ak_local]
name = "Offline Qwen"
base_url = "http://127.0.0.1:11435/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
TOML
mkdir -p "$work/check/.codex"
cp "$work/home/.codex/config.toml" "$work/check/.codex/"
isolated() {
  local home=$1
  shift
  sudo -n /usr/bin/unshare --net /bin/bash -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
  ' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$home" "PATH=$PATH" CI=true GITHUB_ACTIONS=true "$@"
}
isolated "$work/check" timeout -k 5s 150s node ak-control.mjs "$OUT" route
isolated "$work/check" timeout -k 8s 290s node managed/tests/server/review/recover.mjs "$OUT"
remaining=$((810 - SECONDS))
(( remaining > 0 ))
timeout -k 5s "${remaining}s" bash "$here/prepare-model.sh" "$work/models" "$OUT"
deadline=$((SECONDS + 1200))
for index in 1 2 3; do
  trial="$work/trial-$index"
  results="$OUT/trial-$index"
  mkdir -p "$trial/.codex" "$results"
  cp "$work/home/.codex/config.toml" "$trial/.codex/"
  remaining=$((deadline - SECONDS))
  (( remaining > 0 ))
  isolated "$trial" \
    /usr/bin/time -o "$results/tool.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout --kill-after=12s "${remaining}s" bash "$here/serve-model.sh" "$work/models" "$results" node ak-control.mjs "$results"
  node "$here/judge.mjs" "$results/observed.json" | tee "$results/verdict.txt"
done
jq -s -e 'length == 3 and ([.[].recipient] | unique | length == 3) and
  ([.[].tools[].thread] | unique | length == 3) and ([.[].queued[]] | unique | length == 6)' \
  "$OUT"/trial-*/observed.json > "$OUT/independent.json"
