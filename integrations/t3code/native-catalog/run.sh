#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v26.15.1 ]]
: "${HOST_SRC:?}" "${OUT:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
table="$here/../../../docs/architecture/coordination/coverage/t3code/tools.tsv"
revision=d162d2b47b5fcc405cb5aea78ade8af5dca27faf
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
work=$(mktemp -d "$RUNNER_TEMP/t3-catalog.XXXXXXXX")
mkdir -p "$work"/{host,tools} "$OUT"
git rev-parse HEAD > "$OUT/inputs.txt"
git -C "$HOST_SRC" archive "$revision" | tar xf - -C "$work/host"
cd "$work/host"
fixture=apps/server/src/provider/AgentContextBudget.test.ts
{
  echo "$revision"
  node --version
  npm --version
  uname -srmo
  sha256sum "$here"/{judge.mjs,observe.ts,run.sh} "$table" pnpm-lock.yaml pnpm-workspace.yaml LICENSE \
    "$fixture" apps/server/src/mcp/{McpHttpServer,McpInvocationContext,McpToolExposure}.ts \
    apps/server/src/mcp/toolkits/*/tools.ts packages/shared/src/{FeatureFlags,HostProcess,t3McpToolPresentation}.ts \
    packages/provider-core/src/server/mcpSession.ts
  echo "1052896be2d04845d6244dd43e7d893a99eff83a13eb3fa8d80137bd8cd92b59  $table" | sha256sum -c
  echo '935d8f2af0c703f9c39517ee57cc4930b19d02d533be930b63f0e82f93614b43  LICENSE' | sha256sum -c
  [[ $(git hash-object "$fixture") == 6b16723032a135794807c5f573746e9d354c0e39 ]]
  [[ $(git hash-object apps/server/src/mcp/McpHttpServer.ts) == cf77ca283d1e86de067413dd2e77b083897b34d8 ]]
} | tee -a "$OUT/inputs.txt"
node "$here/judge.mjs" "$table" | tee "$OUT/controls.json"

(cd "$work/tools" && npm install --no-audit --no-fund --ignore-scripts --no-save pnpm@12.26.0)
export PATH="$work/tools/node_modules/.bin:$PATH"
[[ $(pnpm --version) == 12.26.0 ]]
pnpm --version >> "$OUT/inputs.txt"
timeout 20m pnpm install --frozen-lockfile --ignore-scripts --filter=t3... \
  --filter=@t3tools/monorepo --filter=@t3tools/scripts '--filter=!@t3tools/web'

testfile=src/provider/U01Catalog.test.ts
test ! -e "apps/server/$testfile"
grep -Fxq 'const layerAdvertisedTools = McpHttpServer.layerTools.pipe(' "$fixture"
sed '/^const layerAdvertisedTools = /,$d' "$fixture" > "apps/server/$testfile"
cat "$here/observe.ts" >> "apps/server/$testfile"
sha256sum "apps/server/$testfile" >> "$OUT/inputs.txt"
cd apps/server

observe() {
  local mode=$1 flags=$2
  local home="$work/home-$mode" report="$work/$mode.json"
  mkdir "$home"
  sudo -n /usr/bin/unshare --net /bin/bash -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
  ' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "PATH=$PATH" "HOME=$home" "USERPROFILE=$home" CI=true \
    "T3CODE_FEATURE_FLAGS=$flags" "CATALOG_MODE=$mode" "CATALOG_SOURCE=$revision" "CATALOG_PATH=$OUT/$mode.json" \
    /usr/bin/time -o "$OUT/$mode.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout -k 5s 295s ./node_modules/.bin/vp test run "$testfile" \
    --reporter=json --outputFile="$report" || {
      if [[ -s "$report" ]]; then
        jq -r '.testResults[] | .message, (.assertionResults[] | select(.status == "failed") | .failureMessages[])' \
          "$report" | head -c 3500 || true
      fi
      return 1
    }
  jq -e '[.testResults[].assertionResults[] | .status] == ["passed"]' "$report"
}
observe full home_widgets
observe defaults ""
node "$here/judge.mjs" "$table" "$OUT"
(cd "$OUT" && sha256sum inputs.txt controls.json full.json defaults.json differences.json verdict.json > SHA256SUMS)
