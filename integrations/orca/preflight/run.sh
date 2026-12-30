#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(uname -m) == x86_64 ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${OUT:?}" "${KERNEL_TGZ:?}"
host=$(realpath "$HOST_SRC")
kernel=$(realpath "$KERNEL_TGZ")
OUT=$(realpath "$OUT")
export OUT
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d "$RUNNER_TEMP/orca.XXXXXXXX")
sha=8a238481be32889e88b0c8c1abe4bb4049069fea
[[ $(git -C "$host" rev-parse HEAD) == "$sha" ]]
git -C "$host" diff --quiet HEAD --
mkdir -p "$work"/{data,home}
cp "$here"/{grade,observe}.mjs "$work/"
(
  cd "$host"
  echo "$sha"
  sha256sum pnpm-lock.yaml package.json LICENSE src/main/runtime/orchestration/db/{orchestration-db,tasks/task-store,decision-gates/decision-gate-store}.ts
) > "$OUT/orca-source.txt"
sha256sum "$here"/{run.sh,grade.mjs,observe.mjs} "$kernel" >> "$OUT/orca-source.txt"

cd "$work"
export HOME="$work/home"
printf '%s\n' '{"private":true,"type":"module"}' > package.json
npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$kernel"
fetch() {
  curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location \
    --max-time 100 --retry 3 --retry-all-errors "$1" --output "$2"
}
# Orca requires a later 24.x than the SDK compatibility job.
fetch https://nodejs.org/dist/v24.16.0/node-v24.16.0-linux-x64.tar.xz node.tar.xz
echo "d804845d34eddc21dc1092b519d643ef40b1f58ec5dec5c22b1f4bd8fabde6c9  node.tar.xz" | sha256sum -c -
tar -xf node.tar.xz --strip-components=2 node-v24.16.0-linux-x64/bin/node

locked() {
  local name=$1 version=$2 folder=$3 hash
  local archive="${name##*/}-$version.tgz"
  hash=$(awk -v pkg="$name@$version" '
    $0 == "  " pkg ":" || $0 == "  \047" pkg "\047:" {
      getline
      if ($0 ~ /integrity: sha512-/) {
        sub(/^.*sha512-/, "")
        sub(/}.*/, "")
        print
        exit
      }
    }' "$host/pnpm-lock.yaml")
  [[ -n $hash ]]
  fetch "https://registry.npmjs.org/$name/-/$archive" "$archive"
  [[ $(openssl dgst -sha512 -binary "$archive" | openssl base64 -A) == "$hash" ]]
  mkdir -p "$folder"
  tar -xzf "$archive" --strip-components=1 -C "$folder"
}
locked zod 4.6.7 node_modules/zod
locked @esbuild/linux-x64 0.28.2 esbuild
mkdir -p node_modules/@orca
ln -s "$host/src/packages/process-host" node_modules/@orca/process-host
NODE_PATH="$work/node_modules" esbuild/bin/esbuild \
  "$host/src/main/runtime/orchestration/db/orchestration-db.ts" --bundle --conditions=orca-source \
  --platform=node --format=cjs --target=node24 --outfile=orca.cjs --metafile="$OUT/orca-build.json"
sha256sum node.tar.xz *.tgz orca.cjs >> "$OUT/orca-source.txt"
for mode in native shadow; do
  timeout 300 env -i HOME="$HOME" OUT="$OUT" ./node --permission --allow-fs-read="$work" \
    --allow-fs-write="$work/data" --allow-fs-write="$OUT" observe.mjs "$mode" | tee "$OUT/$mode.log"
  ./node grade.mjs "$mode" | tee -a "$OUT/$mode.log"
  (cd "$OUT" && sha256sum "$mode.json" > "$mode.sha256")
done
