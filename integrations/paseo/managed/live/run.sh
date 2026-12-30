#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}"
here="$(cd "$(dirname "$0")" && pwd)"
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
[[ $(node --version) == v24.16.0 ]]
work=$(mktemp -d "$RUNNER_TEMP/managed.XXXXXXXX")
mkdir -p "$work"/{source,home,project} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar x -C "$work/source"
cd "$work/source"
{
  echo "$revision"
  node -p 'process.versions'
  npm --version
  sha256sum package-lock.json LICENSE "$here/"{run.sh,prepare.mjs,control.mjs,judge.mjs} "$here"/../plugin/* "$KERNEL_TGZ"
  cd packages/server/src/server
  sha256sum -c <<'HASHES'
1fa595f9a29cccd55131f755511d84261b7511b73cacee78c0f85d7f48ff4223  daemon-worker.ts
9e5c67047c0b054cb2f58a0d273122cf056a392901a533103464b11353f9ae0b  daemon-worker-main.ts
65a490db0c6c8c145c164e9e868f053036f0526a40944b967a6e5de264cf0d1d  bootstrap.ts
3527c0135ff1c721c21105c849d43965bd53af89bef3e402469a10831a766075  plugins/index.ts
8bb627c0d7ca0c05e5dd86b3600f520026e1b3f51501506f05c82f25e908a67c  plugins/settings/index.ts
51003e8d46a1245c714af2f45f42161064b9151518dbd289ca8492121947a578  plugins/plugin-process-protocol.ts
1b1b8ded1b142b7a9d89a876392499ea857a90af9ca60f687aa4c0b7e37daa84  schedule/service.ts
e0183c9c7bba0809643dd0c56817eb241d79fdf6c0983320bc2437a15721e411  session/schedule/schedule-session.ts
HASHES
} | tee "$OUT/inputs.txt"
node "$here/judge.mjs" | tee "$OUT/controls.json"
timeout 20m npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
timeout 10m npm run build:server-deps
for name in original replacement; do
  cp -R "$here/../plugin" "$work/$name"
  (
    cd "$work/$name"
    printf '%s\n' '{"private":true,"type":"module"}' > package.json
    npm install --offline --ignore-scripts --no-fund --no-audit --no-save "$KERNEL_TGZ"
    sha256sum index.server.ts paseo-plugin.json >> "$OUT/inputs.txt"
  )
done

cd packages/server
cp "$here/control.mjs" ./ak-control.mjs
cp "$here/prepare.mjs" .
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
const file = "src/server/schedule/service.ts";
const original = readFileSync(file, "utf8");
const entry = "  async pause(id: string): Promise<StoredSchedule> {";
assert.equal(original.split(entry).length, 2);
writeFileSync(file, 'import { appendFileSync as akAppend } from "node:fs";\n' + original.replace(entry,
  entry + '\n    akAppend(process.env.AK_PAUSE_LOG!, JSON.stringify(id) + "\\n");'));
JS
sha256sum src/server/schedule/service.ts >> "$OUT/inputs.txt"
sudo -n /usr/bin/unshare --net /bin/bash -ec '
  /usr/sbin/ip link set lo up
  exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$work/home" "PATH=$PATH" CI=true \
  /usr/bin/time -o "$OUT/case.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
  timeout --kill-after=10s 290s node ak-control.mjs "$work/original" "$work/replacement" "$work/project" "$OUT/case.json"
node "$here/judge.mjs" "$OUT/case.json" | tee "$OUT/verdict.json"
