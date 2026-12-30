#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}"
here="$(cd "$(dirname "$0")" && pwd)"
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
[[ $(node --version) == v24.16.0 ]]
work=$(mktemp -d "$RUNNER_TEMP/receipts.XXXXXXXX")
mkdir -p "$work"/{host,home,native,native-pending,managed} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar x -C "$work/host"
cd "$work/host"
{
  echo "$revision"
  node -p 'process.versions'
  npm --version
  sha256sum package-lock.json LICENSE "$here/"{run.sh,trace.mjs,bridge.mjs,receiver.mjs,check.mjs,handoff.mjs,../reports.mjs,groups.patch,groups.mjs,groups-judge.mjs}
  sha256sum -c <<'COMPOSER'
b4caaa7702db3efe86f779cad3a18b46febfdc5e50605d8ccfd0a11cef2195c2  packages/app/src/composer/queue/actions.ts
754c6e68070370d6e8f89a0782862308c291f48d0cdca86c5ab5b824b8011d87  packages/app/src/composer/provider-switch/store.ts
COMPOSER
  cd packages/server/src/server
  sha256sum -c <<'HASHES'
aaa02e9e993d4792faa6e8d54b298e53e0a28793250ca0c0d54f530ef3d2e98d  agent/agent-messages/delivery.ts
ccdb91c41d12beb6f00bb4bceec496f0d314cce36656c02d445421341f62702f  websocket-server.ts
8c1450f308d98cd9544933dc6470b97b1b83b80c2a3e31d5903b2147365b775b  message-receipts/index.ts
7501f069fcfbe189d80d2a9093413ded90ead1a55fae80cf2160ece952ea7725  message-receipts/receipts-table.ts
48ee7632ab55ebd725715ea3aad4c5230d6f3935482c0a87565ced51c29ea6da  receipt-lifecycle.ts
3ddadec8c37a6cd813e3f3cdab1162eabc87cb4e5f556364054f28a67479d618  agent/agent-messages/internal/sqlite-store.ts
HASHES
} | tee "$OUT/inputs.txt"
node "$here/check.mjs" | tee "$OUT/controls.json"
node "$here/groups-judge.mjs" | tee "$OUT/groups-controls.json"
timeout 20m npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
timeout 10m npm run build:server-deps
cd packages/server
cp "$here/"{trace,receiver,bridge,handoff,groups}.mjs .
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
const root = "../app/src/composer/";
function isolated(file, name) {
  const source = readFileSync(root + file, "utf8");
  const start = source.indexOf(name);
  const end = source.indexOf("\n}", start);
  if (start < 0 || start !== source.lastIndexOf(name) || end < 0) throw new Error("Unexpected " + file);
  return stripTypeScriptTypes(source.slice(start, end + 2));
}
writeFileSync("composer.mjs", [
  isolated("provider-switch/store.ts", "export function toStagedProviderSwitch("),
  isolated("queue/actions.ts", "export async function editQueuedMessage("),
].join("\n"), { flag: "wx" });
JS
sha256sum composer.mjs >> "$OUT/inputs.txt"
run_busy_queue() {
  local dir="$work/groups-$1-$2" out="$OUT/round-$2/groups-$1"
  mkdir -p "$dir"
  env -i PATH="$PATH" HOME="$dir" CI=true \
    /usr/bin/time -o "$out.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout 60s node --import tsx groups.mjs "$dir" "$out.jsonl"
}
trial() {
  local side=$1 dir="$work/$1/$2" out="$OUT/round-$2"
  mkdir -p "$dir/home" "$out"
  env -i PATH="$PATH" HOME="$dir/home" CI=true \
    /usr/bin/time -o "$out/$side.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout 180s node --input-type=module - "$side" "$dir" "$out" <<'JS'
import { spawnSync } from "node:child_process";
import { copyFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const [side, dir, out] = process.argv.slice(2);
for (const phase of ["save", "restart"]) {
  const task = spawnSync(process.execPath, ["--import", "tsx", "trace.mjs", side, phase, dir],
    { timeout: 60000, encoding: "utf8" });
  assert.ifError(task.error);
  if (phase === "save") {
    assert.equal(task.signal, "SIGKILL", task.stderr);
    assert.equal(task.stdout, "intent,admission,held,receipt-failure,handoff,stopped");
    writeFileSync(out + "/" + side + "-crash.json", JSON.stringify({ hit: task.stdout, signal: task.signal }));
  } else {
    assert.equal(task.status, 0, task.stderr);
    writeFileSync(out + "/" + side + "-restart.json", task.stdout);
  }
  for (const name of ["handoff", "stopped"]) {
    copyFileSync(dir + "/" + name + "/receiver.jsonl", out + "/" + side + "-" + name + "-" + phase + ".jsonl");
  }
}
JS
}
for index in 1 2 3; do
  round="$OUT/round-$index"
  trial native "$index"
  node "$here/check.mjs" "$round/native-restart.json"
  trial native-pending "$index"
  node "$here/check.mjs" "$round/native-restart.json" "$round/native-pending-restart.json"
  run_busy_queue native "$index"
  node "$here/groups-judge.mjs" "$round/groups-native.jsonl"
  sha256sum "$round/groups-native.jsonl" >> "$OUT/inputs.txt"
  sha256sum "$round"/native*-restart.json >> "$OUT/inputs.txt"
done
(
  cd "$work/host"
  git apply --check "$here/groups.patch"
  git apply --numstat "$here/groups.patch" | tee "$OUT/groups-changes.tsv"
  git apply "$here/groups.patch"
  sha256sum packages/server/src/server/{agent/agent-messages/delivery,websocket-server}.ts >> "$OUT/inputs.txt"
)
for index in 1 2 3; do
  round="$OUT/round-$index"
  run_busy_queue patched "$index"
  node "$here/groups-judge.mjs" "$round/groups-native.jsonl" "$round/groups-patched.jsonl" \
    | tee "$round/groups-verdict.json"
done
sha256sum "$KERNEL_TGZ" >> "$OUT/inputs.txt"
mkdir -p "$work/consumer"
(
  cd "$work/consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$KERNEL_TGZ"
)
mkdir -p node_modules receipts
cp "$here/../reports.mjs" .
ln -s ../bridge.mjs receipts/bridge.mjs
ln -s "$work/consumer/node_modules/agentkernel-scheduler" node_modules/agentkernel-scheduler
for index in 1 2 3; do
  round="$OUT/round-$index"
  trial managed "$index"
  node "$here/check.mjs" "$round/native-restart.json" "$round/native-pending-restart.json" \
    "$round/managed-restart.json" | tee "$round/verdict.json"
done
node "$here/check.mjs" --compare "$OUT" | tee "$OUT/verdict.json"
