#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
work=$(mktemp -d "$RUNNER_TEMP/paseo-permissions.XXXXXXXX")
mkdir -p "$work"/{source,consumer,home} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar x -C "$work/source"
cd "$work/source"
{
  echo "$revision"
  node -p 'process.versions'
  npm --version
  sha256sum package-lock.json LICENSE "$here/"{run.sh,exercise.mjs,scope.mjs,judge.mjs} "$KERNEL_TGZ"
  cd packages/server/src/server
  sha256sum -c <<'HASHES'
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
