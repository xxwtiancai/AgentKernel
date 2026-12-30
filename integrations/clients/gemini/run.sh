#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
: "${OUT:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
tool=$here/../../paseo/managed/tool
work=$(mktemp -d "$RUNNER_TEMP/gemini.XXXXXXXX")
mkdir "$work"/{client,home,project,app}
{
  git rev-parse HEAD
  node --version
  npm --version
  uname -a
  echo 'https://github.com/google-gemini/gemini-cli/tree/b562fd5bb55fe49ecd85f68a8d96c9e14d81f2a0'
  sha256sum "$here/"*.mjs "$here/run.sh" "$tool"/{prepare,serve}-model.sh
} > "$OUT/inputs.txt"
node --test "$here/gateway.test.mjs" | tee "$OUT/controls.tap"
npm pack --ignore-scripts --json --pack-destination "$OUT" > "$OUT/sdk.json"
(cd "$OUT"; sha256sum *.tgz > SHA256SUMS)
cp "$here"/{gateway,client,live}.mjs "$work/app/"
(
  cd "$work/app"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-save --no-audit --no-fund "$OUT"/*.tgz
)
(
  cd "$work/client"
  npm install --ignore-scripts --no-save --no-fund --no-audit @google/gemini-cli@0.74.1
  jq -e '.packages["node_modules/@google/gemini-cli"] |
    .version == "0.74.1" and .license == "Apache-2.0" and
    .integrity == "sha512-QeBEtT+qh/1nqv+MxV6gGlGNzitJ0X5B2cy77vmAz35vlcwxYYGua1H7KsSn38MUsEceL7IqV7Ok/kgoAb/ZJg=="' \
    node_modules/.package-lock.json
  sha256sum node_modules/.package-lock.json node_modules/.bin/gemini >> "$OUT/inputs.txt"
)
binary=$work/client/node_modules/.bin/gemini
isolated() {
  sudo -n /usr/bin/unshare --net /bin/bash -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
  ' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$work/home" "PATH=$PATH" CI=true GITHUB_ACTIONS=true "$@"
}
cd "$work/project"
isolated timeout -k 5s 30s "$binary" --version | tee "$OUT/client.txt"
grep -Fxq '0.74.1' "$OUT/client.txt"
left=$((810 - SECONDS))
(( left > 0 ))
timeout -k 5s "${left}s" bash "$tool/prepare-model.sh" "$work/model" "$OUT"
isolated /usr/bin/time -o "$OUT/run.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
  timeout -k 5s 1200s bash "$tool/serve-model.sh" "$work/model" "$OUT" \
  node "$work/app/live.mjs" "$binary" "$OUT" "$work/project"
jq -e '.ok and .phase == "complete" and .task == .replayed and .requests == 1 and
  .inputTokens > 0 and .outputTokens > 0 and .inputTokens + .outputTokens <= 32768' "$OUT/observation.json"
