#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
: "${OUT:?}" "${RUNNER_TEMP:?}" "${CLIENT:?}"
here=$(cd "$(dirname "$0")" && pwd)
tool=$here/../paseo/managed/tool
work=$(mktemp -d "$RUNNER_TEMP/agent-clients.XXXXXXXX")
mkdir "$work"/{client,home,project,app}
{
  git rev-parse HEAD
  echo "$CLIENT"
  node --version
  npm --version
  uname -a
  sha256sum "$here/"*.mjs "$here/"*.sh "$tool"/{prepare,serve}-model.sh
} > "$OUT/inputs.txt"
node --test "$here/compat.test.mjs" | tee "$OUT/controls.tap"
npm pack --ignore-scripts --json --pack-destination "$OUT" > "$OUT/sdk.json"
(cd "$OUT"; sha256sum *.tgz > SHA256SUMS)
cp "$here"/{adapter,meter,review}.mjs "$work/app/"
(
  cd "$work/app"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-save --no-audit --no-fund "$OUT"/*.tgz
)
case "$CLIENT" in
  pi)
    cd "$work/client"
    npm install --no-save --ignore-scripts --no-audit --no-fund @earendil-works/pi-coding-agent@1.12.0
    jq -e '.packages["node_modules/@earendil-works/pi-coding-agent"] |
      .version == "1.12.0" and .license == "MIT" and
      .integrity == "sha512-DI7YaoRnLoudJD1Foj+eN1aqTuXowMkM8Biix+IAstlSNPOMSdcESqQO8/YGLenf/JZOBzt5Cgc4FZs+ZANtXQ=="' \
      node_modules/.package-lock.json
    sha256sum node_modules/.package-lock.json >> "$OUT/inputs.txt"
    binary=$work/client/node_modules/.bin/pi
    version=1.12.0
    ;;
  opencode)
    cd "$work/client"
    url=https://github.com/anomalyco/opencode/releases/download/v2.7.0/opencode-linux-x64.tar.gz
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 20 --max-time 200 \
      --max-filesize 536870912 "$url" -o client.tar.gz
    echo 'da3079ad0a80fa2c4c751ac5a14e1d6f7877f2529cbc417a039fe563e7171c60  client.tar.gz' | sha256sum -c -
    tar --no-same-owner -xzf client.tar.gz
    binary=$work/client/opencode
    version=2.7.0
    ;;
  *) exit 1 ;;
esac
test -x "$binary"
sha256sum "$binary" >> "$OUT/inputs.txt"
isolated() {
  sudo -n /usr/bin/unshare --net /bin/bash -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
  ' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$work/home" "PATH=$PATH" CI=true GITHUB_ACTIONS=true "$@"
}
cd "$work/project"
isolated timeout -k 5s 30s "$binary" --version | tee "$OUT/client.txt"
grep -Fq "$version" "$OUT/client.txt"
left=$((810 - SECONDS))
(( left > 0 ))
timeout -k 5s "${left}s" bash "$tool/prepare-model.sh" "$work/model" "$OUT"
isolated /usr/bin/time -o "$OUT/run.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
  timeout -k 5s 1200s bash "$tool/serve-model.sh" "$work/model" "$OUT" \
  bash -ec '
    status=0
    for sample in prior fresh; do
      mkdir -p "$3/$sample" "$4/$sample/project" "$4/$sample/home"
      HOME="$4/$sample/home" node "$4/app/review.mjs" "$1" "$2" "$3/$sample" "$4/$sample/project" "$sample" || status=1
    done
    exit "$status"
  ' _ "$CLIENT" "$binary" "$OUT" "$work"
for sample in prior fresh; do
jq -e --arg client "$CLIENT" --arg sample "$sample" --slurpfile log "$OUT/$sample/chat.jsonl" '
  .sample == $sample and
  .ok and .phase == "complete" and .name == $client and .task == .replayed and .requests == 1 and
  .inputTokens > 0 and .outputTokens > 0 and .inputTokens + .outputTokens <= 32768 and
  .reply == (.queue | map(select(.ready)) | min_by(.order) | .name) and
  ($log | map(.event)) == ["request","response"] and
  .prompt == $log[0].input and .replyHash == $log[1].output and
  .inputTokens == $log[1].inputTokens and .outputTokens == $log[1].outputTokens and
  ($client != "pi" or (.system != null and .system == $log[0].system))' "$OUT/$sample/observation.json"
done
