#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${HOST_SRC:?}" "${OUT:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
work=$(mktemp -d "$RUNNER_TEMP/paseo-catalog.XXXXXXXX")
mkdir -p "$work"/{source,home,clients} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar x -C "$work/source"
cd "$work/source"
{
  echo "$revision"
  node -p 'process.versions'
  npm --version
  sha256sum package-lock.json LICENSE "$here"/{run.sh,*.mjs}
  cd packages/server/src/server
  sha256sum -c <<'HASHES'
65a490db0c6c8c145c164e9e868f053036f0526a40944b967a6e5de264cf0d1d  bootstrap.ts
45f9bca27805cff9df068f6ce53af4dc7a3c3d26224dabee3c6a6ce02dcc1b24  auth.ts
9765ec23ef9fe220465af0fbceb2068094f21b40a7dab0a015ae1d54788628fc  agent/agent-manager.ts
3c30f6ee906b558972c6f14e58e424163e0b9e4f4d7e5901351b6d4893c44ee9  agent/mcp-server.ts
1553184716897a60fa3e5de148dc4a161f5bc82d5767d5a714eec632cb00101c  agent/mcp-token-registry.ts
196bb04cdd72cfb670279cd3564ae1691d7125777478342e05322995dfebe1a2  agent/paseo-tool-policy.ts
5ca109e62992983c71ff7eda1ca16e4db0a2a724bba4d825217da2f0a08fae74  agent/tools/tool-metadata.ts
d44b8f21c66d6a30ec19e61961331807cd160b85b45c92ac15e4eeb08db873a6  agent/tools/paseo-tools.ts
823735d39300ca4980cc601c42f2247c460004f2560bc36a543f930d4a90b424  authorization/operation-permissions.ts
46e10170143ebb97c37f0f37e8ccc196d894fc330b34ee7fc6cb5c9908c14a60  test-utils/owner-request.ts
HASHES
} | tee "$OUT/inputs.txt"
table="$here/../../../docs/architecture/coordination/coverage/paseo-tools.tsv"
echo "645834af12e2f28eeda8020145fb214de482103dedf4e97242acbd00ab615804  $table" | sha256sum -c
node "$here/judge.mjs" "$table" | tee "$OUT/controls.json"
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
cp "$here/observe.mjs" ./observe.mjs
home="$work/home"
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
  /usr/bin/time -o "$OUT/catalog.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
  timeout -k 5s 150s node --import tsx observe.mjs "$table" "$OUT" >"$work/private.log" 2>&1 || {
    if [[ -f "$OUT/observed.json" ]]; then jq -r '.phase' "$OUT/observed.json"; fi
    exit 1
  }
node "$here/judge.mjs" "$table" "$OUT" | tee "$OUT/verdict.json"
