#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
work=$(mktemp -d "$RUNNER_TEMP/paseo-creation.XXXXXXXX")
mkdir -p "$work"/{source,consumer,clients} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar x -C "$work/source"
cd "$work/source"
{
  echo "$revision"
  node -p 'process.versions'
  npm --version
  sha256sum package-lock.json LICENSE "$here/"{run.sh,control.mjs,workspace.mjs,judge.mjs,instrument.mjs} "$KERNEL_TGZ"
  cd packages/server/src/server
  sha256sum -c <<'HASHES'
1fa595f9a29cccd55131f755511d84261b7511b73cacee78c0f85d7f48ff4223  daemon-worker.ts
41aa41d20e233168ab2e6b733ff6dbdab292f6d3c367faf1c585f1314f3a32c1  creation/index.ts
d964992fc3302c73f2c1fe1ec10517bbda59803ab2dbbdae6a77e850f534d7e4  creation/receipts-table.ts
1ef4065b85dc3bd28c01789079c1b933685ac439fbaced43c7ad2ed30d2fcbeb  session.ts
a2542d8b443bc68111a8de90fd6d3bd5b061d7c4523bdad79cd6a86a49466292  workspace-registry-table.ts
9765ec23ef9fe220465af0fbceb2068094f21b40a7dab0a015ae1d54788628fc  agent/agent-manager.ts
9c75f05eef8eb08ab83619173da1773b03418003231c745d699626b427be035a  agent/providers/codex-app-server-agent.ts
c32e141f609ac652834d4c85688b0428174e70ed29d39accdcd71b62592a42e2  session/workspace-provisioning/workspace-provisioning-service.ts
HASHES
} | tee "$OUT/inputs.txt"
node "$here/judge.mjs" | tee "$OUT/controls.json"
timeout 20m npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
timeout 10m npm run build:server-deps
(
  cd "$work/consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$KERNEL_TGZ"
  cp "$here/workspace.mjs" .
)
cd packages/server
cp "$here/control.mjs" ./ak-creation.mjs

trial() {
  local phase=$1 side=$2
  local name="$phase-$side-$sample"
  mkdir -p "$work/$name/.codex"
  sudo -n /usr/bin/unshare --net /bin/bash -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
  ' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$work/$name" "PATH=$PATH" CI=true \
    /usr/bin/time -o "$OUT/$name.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout --kill-after=10s 280s node ak-creation.mjs "$phase" "$side" "$OUT/$name.json" "$work/consumer/workspace.mjs"
}
pair() {
  local phase=$1 sample
  for sample in 1 2 3; do
    trial "$phase" native
    node "$here/judge.mjs" "$phase" "$OUT/$phase-native-$sample.json"
    sha256sum "$OUT/$phase-native-$sample.json" >> "$OUT/inputs.txt"
    trial "$phase" managed
    node "$here/judge.mjs" "$phase" "$OUT/$phase-native-$sample.json" "$OUT/$phase-managed-$sample.json" \
      | tee "$OUT/$phase-verdict-$sample.json"
  done
}

pair stock
node "$here/instrument.mjs"
sha256sum src/server/creation/index.ts src/server/agent/agent-manager.ts >> "$OUT/inputs.txt"
pair workspace
(
  cd "$work/clients"
  npm install --no-audit --no-fund --ignore-scripts --no-save @openai/codex@0.180.0
)
export PATH="$work/clients/node_modules/.bin:$PATH"
codex --version | tee "$OUT/client.txt"
grep -Fq '0.180.0' "$OUT/client.txt"
pair agent
