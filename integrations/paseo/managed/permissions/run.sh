#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
work=$(mktemp -d "$RUNNER_TEMP/paseo-permissions.XXXXXXXX")
mkdir -p "$work"/{source,consumer,home,clients} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar x -C "$work/source"
cd "$work/source"
{
  echo "$revision"
  node -p 'process.versions'
  npm --version
  sha256sum package-lock.json LICENSE "$here"/{run.sh,*.mjs,session.patch} "$KERNEL_TGZ"
  cd packages/server/src/server
  sha256sum -c <<'HASHES'
65a490db0c6c8c145c164e9e868f053036f0526a40944b967a6e5de264cf0d1d  bootstrap.ts
0d210ea911ca9713a63e758ee540b5d786b70a956296192e59cd2c0ec0c1be71  agent/provider-registry.ts
1ef4065b85dc3bd28c01789079c1b933685ac439fbaced43c7ad2ed30d2fcbeb  session.ts
9c75f05eef8eb08ab83619173da1773b03418003231c745d699626b427be035a  agent/providers/codex-app-server-agent.ts
44951191c24501adacb8d466cafe18da358a046a50213f8bc3a36d34f6fccad0  agent/agent-caller-policy.ts
d973b74b671d1df9c2422ed3a9b3ec9f4f3f5097b058ebac8c99cefe7abc87e1  agent/agent-storage.ts
9765ec23ef9fe220465af0fbceb2068094f21b40a7dab0a015ae1d54788628fc  agent/agent-manager.ts
196bb04cdd72cfb670279cd3564ae1691d7125777478342e05322995dfebe1a2  agent/paseo-tool-policy.ts
db3a3a5dc5333a7b260ef7bac43fe4e5cce0f7ff901100f221c9bb214bd948f5  agent/tool-policy.ts
5ca109e62992983c71ff7eda1ca16e4db0a2a724bba4d825217da2f0a08fae74  agent/tools/tool-metadata.ts
6b2100e3929801a4316b2e359ef8b3386e60aa42f7905ee179f3283152de1e0d  authorization/index.ts
d44b8f21c66d6a30ec19e61961331807cd160b85b45c92ac15e4eeb08db873a6  agent/tools/paseo-tools.ts
303cceecbad5e95934fc8f746e6b3d2df649b6a9b7e32d4411c6237d16530093  agent/provider-snapshot-manager.ts
HASHES
} | tee "$OUT/inputs.txt"
node "$here/judge.mjs" | tee "$OUT/controls.json"
node "$here/device-judge.mjs" | tee "$OUT/device-controls.json"
git apply --check "$here/session.patch"
timeout 20m npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
timeout 10m npm run build:server-deps
(
  cd "$work/consumer"
  printf '%s\n' '{"private":true,"type":"module"}' >package.json
  npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$KERNEL_TGZ"
)
cd packages/server
mkdir -p node_modules
ln -s "$work/consumer/node_modules/agentkernel-scheduler" node_modules/agentkernel-scheduler
cp "$here"/{exercise,scope}.mjs .
sudo -n /usr/bin/unshare --net /bin/bash -ec '
  exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$work/home" "PATH=$PATH" CI=true \
  /usr/bin/time -o "$OUT/permissions.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
  timeout --kill-after=10s 150s node --import tsx exercise.mjs "$OUT/permissions.json"
node "$here/judge.mjs" "$OUT/permissions.json" | tee "$OUT/verdict.json"
(
  cd "$work/clients"
  npm install --no-audit --no-fund --ignore-scripts --no-save @openai/codex@0.180.0
)
export PATH="$work/clients/node_modules/.bin:$PATH"
codex --version | tee "$OUT/client.txt"
grep -Fq '0.180.0' "$OUT/client.txt"
sha256sum "$work/clients/node_modules/.package-lock.json" >> "$OUT/inputs.txt"
cp "$here"/{devices,named}.mjs .

run_devices() {
  local side=$1 home="$work/$1"
  mkdir -p "$home/.codex"
  cat > "$home/.codex/config.toml" <<'TOML'
model_provider = "offline"
[model_providers.offline]
name = "Offline permission check"
base_url = "http://127.0.0.1:11435/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
TOML
  sudo -n /usr/bin/unshare --net /bin/bash -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
  ' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$home" "USERPROFILE=$home" "PATH=$PATH" CI=true \
    "CODEX_HOME=$home/.codex" "PASEO_HOME=$home" PASEO_LISTEN=127.0.0.1:0 PASEO_RELAY_ENABLED=false \
    PASEO_WEB_UI_ENABLED=false PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD=0 \
    /usr/bin/time -o "$OUT/$side.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout --kill-after=10s 180s node --import tsx devices.mjs "$side" "$OUT/$side.json"
}

run_devices native
sha256sum "$OUT/native.json" >> "$OUT/inputs.txt"
(cd "$work/source" && git apply "$here/session.patch")
sha256sum src/server/{session,agent/agent-manager}.ts >> "$OUT/inputs.txt"
run_devices managed
node "$here/device-judge.mjs" "$OUT" | tee "$OUT/device-verdict.json"
