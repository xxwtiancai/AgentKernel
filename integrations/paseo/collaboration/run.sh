#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${HOST_SRC:?}" "${OUT:?}" "${KERNEL_TGZ:?}" "${RUNNER_TEMP:?}"
mode=control
case "$OPERATION" in
  handoff-control) OPERATION=handoff ;;
  handoff-crash-[123]) OPERATION=handoff; mode=crash ;;
  grouping|export) ;;
  *) exit 1 ;;
esac
here=$(cd "$(dirname "$0")" && pwd)
host=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$host" ]]
work=$(mktemp -d "$RUNNER_TEMP/collaboration.XXXXXXXX")
mkdir -p "$work"/{host,consumer,clients,home/.codex} "$OUT"
shared=$here/../managed
old=c0accf5796c054f3c5a7efb20db2e85ea9af049e
[[ $(git -C "$HISTORICAL" rev-parse HEAD) == "$old" ]]
src=packages/server/src/server/agent
frozen=$HISTORICAL/$src/agent-messages/delivery.ts
node --test "$here/grouping/index.test.mjs" "$here/messages.test.mjs" "$here/claude/receipt.test.mjs" "$shared/tool/meter.test.mjs" | tee "$OUT/controls.tap"
node "$here/grouping/verify.mjs" "$frozen" "$HOST_SRC/$src/agent-messages/delivery.ts" \
  "$HOST_SRC/$src/agent-prompt.ts" "$HISTORICAL/LICENSE" | tee "$OUT/grouping.json"
node "$here/compare.mjs" "$here/../../../docs/architecture/coordination/evidence/v2/5a1dfaf/paseo" "$frozen" controls | tee "$OUT/judge-controls.json"
case "${HOST_VERSION:?}" in
  0.23.1) git -C "$HOST_SRC" archive "$host" | tar x -C "$work/host" ;;
  0.22.4) host=$old; git -C "$HISTORICAL" archive "$old" | tar x -C "$work/host" ;;
  *) exit 1 ;;
esac
cd "$work/host"
jq -e --arg expected "$HOST_VERSION" '.version == $expected' packages/server/package.json
{
  echo "$host"
  node -p 'process.versions'
  sha256sum package-lock.json LICENSE "$KERNEL_TGZ" "$here"/*.{mjs,sh} "$here"/{grouping,claude}/*.mjs "$shared/tool/"{meter.mjs,serve-model.sh,prepare-model.sh}
  if [[ $host == "$old" ]]; then
    sha256sum "$here"/legacy/*.mjs
    (cd packages/server && node "$here/legacy/host.mjs" --preflight)
  else
  sha256sum -c <<'HASHES'
9c75f05eef8eb08ab83619173da1773b03418003231c745d699626b427be035a  packages/server/src/server/agent/providers/codex-app-server-agent.ts
770bccb4a6346364ae430762663fadcd2fb6e4b453ee8f9508a3668a75c4f149  packages/server/src/server/agent/providers/codex/app-server-transport.ts
ccdb91c41d12beb6f00bb4bceec496f0d314cce36656c02d445421341f62702f  packages/server/src/server/websocket-server.ts
1ef4065b85dc3bd28c01789079c1b933685ac439fbaced43c7ad2ed30d2fcbeb  packages/server/src/server/session.ts
aaa02e9e993d4792faa6e8d54b298e53e0a28793250ca0c0d54f530ef3d2e98d  packages/server/src/server/agent/agent-messages/delivery.ts
HASHES
  fi
} | tee "$OUT/tools.txt"
if [[ $host != "$old" ]]; then
git apply --check "$shared/codex-input/forward.patch"
git apply "$shared/codex-input/forward.patch"
git apply --check "$shared/receipts/groups.patch"
git apply "$shared/receipts/groups.patch"
fi
(
  cd "$work/consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$KERNEL_TGZ"
)
(
  cd "$work/clients"
  npm install --no-audit --no-fund --no-save @openai/codex@0.180.0 @anthropic-ai/claude-code@2.1.150
)
export PATH="$work/clients/node_modules/.bin:$PATH"
codex --version | tee "$OUT/client.txt"
grep -Fq '0.180.0' "$OUT/client.txt"
claude --version | tee "$OUT/claude.txt"
grep -Fq '2.1.150' "$OUT/claude.txt"
sha256sum "$work/clients/node_modules/.package-lock.json" >> "$OUT/tools.txt"
npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
npm run build:server-deps
cd packages/server
mkdir -p node_modules managed/receipts
ln -s "$work/consumer/node_modules/agentkernel-scheduler" node_modules/agentkernel-scheduler
bash "$shared/review/package.sh" "$work/consumer/node_modules" "$OUT"
echo "87d53d08a8eeeba984bf80adb67e6ef4bf14577d49bc844bf7ab1e3dae470617  $OUT/ak-review-0.2.0-g3.14.tar.gz" | sha256sum -c
tar xzf "$OUT/ak-review-0.2.0-g3.14.tar.gz" -C managed
if [[ $host == "$old" ]]; then
  node --test "$here"/legacy/*.test.mjs | tee "$OUT/legacy.tap"
  node "$here/legacy/providers.mjs"
  node "$here/legacy/host.mjs"
  mkdir legacy
  cp "$here"/legacy/{auth,bridge,caller}.mjs legacy/
  cp -R "$shared/legacy/plugin" legacy/
else
node "$shared/codex-input/instrument.mjs"
node "$shared/review/attach-gateway.mjs"
node "$here/claude/attach.mjs"
node "$here/codex.mjs"
fi
sha256sum src/server/agent/providers/claude/agent.ts >> "$OUT/tools.txt"
mkdir -p grouping claude
cp "$shared/live/prepare.mjs" "$shared/tool/meter.mjs" "$here"/{pair,dispatch,messages,worktree}.mjs .
cp -R "$here/export" .
if [[ $OPERATION == handoff ]]; then
  [[ $HOST_VERSION == 0.23.1 ]]
  cp -R "$here/handoff" .
  sha256sum handoff/*.mjs >> "$OUT/tools.txt"
  node handoff/observe-writer.mjs
  sha256sum src/server/plugins/runtime.ts >> "$OUT/tools.txt"
  sed -i 's@/\^ak2-\[a-f0-9\]@/^(?:ak2|a1)-[a-f0-9]@' src/server/websocket-server.ts
  grep -Fq '/^(?:ak2|a1)-[a-f0-9]' src/server/websocket-server.ts
fi
cp "$here/grouping/"{index,predicate}.mjs grouping/
cp "$here/claude/receipt.mjs" claude/
sha256sum src/server/agent/providers/{codex-app-server-agent,codex/app-server-transport}.ts \
  src/server/{websocket-server,session,agent/agent-messages/delivery}.ts >> "$OUT/tools.txt"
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
isolated() {
  local home=$1
  shift
  sudo -n /usr/bin/unshare --net /bin/bash -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
  ' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$home" "PATH=$PATH" CI=true GITHUB_ACTIONS=true "$@"
}

mkdir "$work/check"
if [[ $OPERATION == handoff ]]; then
  isolated "$work/check" timeout -k 5s 90s node --test handoff/*.test.mjs | tee "$OUT/handoff.tap"
fi
isolated "$work/check" timeout -k 5s 90s node --test "$here"/export/*.test.mjs | tee "$OUT/export.tap"
isolated "$work/check" timeout -k 8s 135s node pair.mjs "$OUT" "$frozen" routes "$OPERATION" "$HOST_VERSION"
remaining=$((810 - SECONDS))
(( remaining > 0 ))
timeout -k 5s "${remaining}s" bash "$shared/tool/prepare-model.sh" "$work/models" "$OUT"
exitCode=0
for side in native managed; do
  result="$OUT/$side"
  mkdir -p "$work/$side/.codex" "$result"
  cp "$work/home/.codex/config.toml" "$work/$side/.codex/"
  cp "$OUT/routes.json" "$result/"
  isolated "$work/$side" /usr/bin/time -o "$result/pair.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout --kill-after=10s 1220s bash "$shared/tool/serve-model.sh" "$work/models" "$result" \
      node pair.mjs "$result" "$frozen" "$side" "$OPERATION" "$HOST_VERSION" "$mode" || exitCode=$?
  if [[ -s "$result/pair.json" ]]; then sha256sum "$result/pair.json" >> "$OUT/tools.txt"; fi
done
node "$here/hosts.mjs" "$OUT" "$HOST_VERSION" | tee "$OUT/host.json"
if [[ $OPERATION == handoff ]]; then
  node handoff/judge.mjs "$OUT" "$frozen" "$mode" | tee "$OUT/verdict.json"
elif [[ $OPERATION == export ]]; then
  isolated "$work/check" timeout -k 5s 45s node "$here/export/verify.mjs" "$OUT" | tee "$OUT/verdict.json"
else
  node "$here/compare.mjs" "$OUT" "$frozen" | tee "$OUT/verdict.json"
fi
exit "$exitCode"
