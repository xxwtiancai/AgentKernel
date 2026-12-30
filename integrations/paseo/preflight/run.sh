#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]
: "${HOST_SRC:?}" "${OUT:?}" "${KERNEL_TGZ:?}" "${RUNNER_TEMP:?}"
here="$(cd "$(dirname "$0")" && pwd)"
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ "$(git -C "$HOST_SRC" rev-parse HEAD)" == "$revision" ]]
git -C "$HOST_SRC" diff --quiet HEAD -- packages/server/src package-lock.json
work="$(mktemp -d "$RUNNER_TEMP/paseo-queue.XXXXXXXX")"
mkdir -p "$OUT" "$work/home"
cp "$here/native.mjs" "$work/"
printf '%s\n' '{"private":true,"type":"module"}' > "$work/package.json"
{
  echo "$revision"
  node --version
  npm --version
  sha256sum "$HOST_SRC/package-lock.json" "$here/"{native,judge}.mjs "$here/run.sh"
} > "$OUT/paseo-inputs.txt"
node "$here/judge.mjs" > "$OUT/paseo-controls.json"

cd "$work"
node --input-type=module - "$HOST_SRC/packages/server/src/server" <<'JS'
import { stripTypeScriptTypes } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

for (const path of [
  "database/index", "database/internal/daemon-database", "database/internal/wal-checkpointer",
  "private-files", "agent/agent-messages/store", "agent/agent-messages/internal/queue-state",
  "agent/agent-messages/internal/sqlite-store",
]) {
  const source = readFileSync(join(process.argv[2], path + ".ts"), "utf8");
  const target = join("server", path + ".js");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, stripTypeScriptTypes(source, { mode: "transform" }));
}
JS
find server -name '*.js' -print0 | sort -z | xargs -0 sha256sum >> "$OUT/paseo-inputs.txt"
run_trace() {
  env -i PATH="$PATH" HOME="$work/home" timeout 60s node native.mjs "$1" > "$OUT/paseo-$1.json"
}
run_trace native
node "$here/judge.mjs" "$OUT/paseo-native.json"
sha256sum "$OUT/paseo-native.json" >> "$OUT/paseo-inputs.txt"

sha256sum "$KERNEL_TGZ" >> "$OUT/paseo-inputs.txt"
npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$KERNEL_TGZ"
run_trace shadow
node "$here/judge.mjs" "$OUT/paseo-native.json" "$OUT/paseo-shadow.json" | tee "$OUT/paseo-verdict.json"
