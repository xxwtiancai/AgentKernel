#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${HOST_SRC:?}" "${OUT:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
pin=8a238481be32889e88b0c8c1abe4bb4049069fea
base=3efcb0dbcdc013af8b4b098a7b71d618d60f7fde
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$pin" ]]
git -C "$HOST_SRC" diff --quiet HEAD --
work=$(mktemp -d "$RUNNER_TEMP/orca-catalog.XXXXXXXX")
mkdir "$work"/{host,home,baseline} "$OUT"
git -C "$HOST_SRC" archive "$pin" | tar xf - -C "$work/host"
for file in orca.md orca-cli.tsv; do
  git show "$base:docs/architecture/coordination/coverage/$file" > "$work/baseline/$file"
done
{
  git rev-parse HEAD
  echo "$pin"
  echo "$base"
  node --version
  uname -srmo
  sha256sum "$here"/*.{mjs,sh}
  cd "$work"
  sha256sum -c <<'SUMS'
ff1b611f80580d49f4b97e93a97b24eb050b0671b26b8afe16341fab699112f3  host/LICENSE
6c67342f23c196d91f323f1a7b93d413942edc3bbe226fab6a83d66db10ca3c2  host/pnpm-lock.yaml
804c7e04d8b901a956f0a8bad8ed2753acfcd7a48a8bb4796b17688587e0eb38  baseline/orca.md
9adabb24fab292741d4fec8bbf3c92ec9554a6a03c92f9aa3ae679467d14711c  baseline/orca-cli.tsv
SUMS
  sha256sum host/src/cli/{discovery/agent-context,arguments/args,specs/orchestration*}.ts \
    host/src/main/runtime/rpc/{callers/{declared-rpc-callers.generated,rpc-caller-scope},server/runtime-rpc-mobile-method-routing}.ts \
    host/src/main/bots/team-share/teammate-rules.ts host/src/shared/rpc-contract/rpc-params-catalog.generated.ts \
    host/src/shared/orchestration/orchestration-{rpc-contract,runtime-capabilities}.ts
} | tee "$OUT/environment.txt"
cd "$work"
node "$here/grade.mjs" controls baseline | tee "$OUT/controls.json"
cp host/src/shared/rpc-contract/rpc-params-catalog.generated.ts baseline/
cp "$here/observe.mjs" .
printf '%s\n' '{"private":true}' > package.json
npm install --no-fund --ignore-scripts --no-audit --no-save zod@4.6.7 @esbuild/linux-x64@0.28.2
for spec in zod@4.6.7 @esbuild/linux-x64@0.28.2; do
  hash=$(awk -v pkg="$spec" '
    $0 == "  " pkg ":" || $0 == "  \047" pkg "\047:" {
      getline
      if ($0 ~ /integrity: sha512-/) {
        sub(/^.*integrity: /, "")
        sub(/}.*/, "")
        print
        exit
      }
    }' host/pnpm-lock.yaml)
  [[ $hash == sha512-* ]]
  jq -e --arg name "node_modules/${spec%@*}" --arg hash "$hash" \
    '.packages[$name].integrity == $hash' node_modules/.package-lock.json
done
node_modules/@esbuild/linux-x64/bin/esbuild observe.mjs \
  --bundle --conditions=orca-source --platform=node --format=cjs --target=node24 \
  --outfile=catalog.cjs --metafile="$OUT/build.json"
sha256sum node_modules/.package-lock.json catalog.cjs >> "$OUT/environment.txt"
sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$(id -u)" --regid="$(id -g)" \
  --clear-groups --no-new-privs /usr/bin/env -i HOME="$work/home" GITHUB_ACTIONS=true \
  /usr/bin/time -o "$OUT/observe.time" -f 'seconds=%e maxRSSKiB=%M status=%x' \
  timeout -k 5s 60s "$(command -v node)" --permission --allow-fs-read="$work/catalog.cjs" \
  "$work/catalog.cjs" > "$OUT/observed.json"
cp "$OUT/observed.json" baseline/
node "$here/grade.mjs" verify baseline | tee "$OUT/verdict.json"
git -C "$HOST_SRC" diff --quiet HEAD --
(cd "$OUT" && sha256sum environment.txt controls.json observed.json observe.time verdict.json build.json > SHA256SUMS)
