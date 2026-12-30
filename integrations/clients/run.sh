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
source "$here/install.sh"
install_agentkernel_client "$CLIENT" "$work/client"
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
      mkdir -p "$3/$sample" "$4/$sample/home"
      HOME="$4/$sample/home" node "$4/app/review.mjs" "$1" "$2" "$3/$sample" "$sample" || status=1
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
