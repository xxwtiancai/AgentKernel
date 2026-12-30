#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}"
here=$(cd "$(dirname "$0")" && pwd)
revision=c0accf5796c054f3c5a7efb20db2e85ea9af049e
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
work=$(mktemp -d "$RUNNER_TEMP/legacy.XXXXXXXX")
mkdir -p "$work"/{source,home,private,workspace,consumer} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar x -C "$work/source"
cd "$work/source"
{
  echo "$revision"
  node -p 'process.versions'
  npm --version
  sha256sum package-lock.json LICENSE "$here/"{run.sh,control.mjs,owner.mjs,judge.mjs} "$here"/plugin/* "$KERNEL_TGZ"
  jq -e '.version == "0.22.4"' package.json packages/{server,plugin,client}/package.json
  sha256sum -c <<'HASHES'
5a57fa74a51f111c0673331148b1759e63ff9527c94be637673d375a2a540353  packages/server/src/server/owner-ipc.ts
434de01c47346221b1b74dd09fd6b078ffa9e5521a295c549420b16fd9bcd44e  packages/server/src/server/daemon-worker.ts
fb0b804dd16c854d9f10000c4cde30e0a9a4ee8a4878261dd7a6023d5d5e9957  packages/server/src/server/authorization/operation-permissions.ts
4b11c5b760720b0369e8f6fd67e8ad0cdf1bf11f68dbeb99236fbdbe3d66fe65  packages/plugin/src/server/contracts.ts
4fa1fd0738710fb197cbeab7371d5a17642c99efcf4b230bf32a1bfc49eecd14  packages/server/src/server/plugins/plugin-process.ts
17c32647f83ec77bdf2b9747b0f6faff5732fc61c8b3a41fc9d387e52fb748da  packages/server/src/server/schedule/service.ts
7b15d2650c770d74f0d0e9a08fec852c7d898b69e0e201533aa3e2299dc35ff8  packages/server/src/server/connected-clients.ts
eff838611722e9a6057f5134c04eed146968e2b6fd9a32469b383b0dd28761fa  packages/server/src/server/session.ts
242e407f12abd18011f1957ff6b2e01603c2db62688de888f9ed9d93102303d9  packages/client/src/daemon-client-core.ts
4b63250e07c389d4b2f4e4710e7188956fa9d6ee543274092e4d729f30e0b2ef  packages/server/src/server/websocket-server.ts
HASHES
} | tee "$OUT/inputs.txt"
node "$here/judge.mjs" | tee "$OUT/controls.json"
timeout 20m npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
timeout 10m npm run build:server-deps
(
  cd "$work/consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-fund --no-audit --no-save "$KERNEL_TGZ"
)
cd packages/server
mkdir -p node_modules
ln -s "$work/consumer/node_modules/agentkernel-scheduler" node_modules/agentkernel-scheduler
cp -R "$here/plugin" "$work/plugin"
cp "$here/"{control,owner}.mjs .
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
  timeout --kill-after=10s 280s node control.mjs "$work/plugin" "$work/private" "$work/workspace" "$OUT/case.json"
node "$here/judge.mjs" "$OUT/case.json" | tee "$OUT/verdict.json"
