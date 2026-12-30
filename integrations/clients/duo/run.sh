#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
: "${OUT:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
tool=$here/../../paseo/managed/tool
work=$(mktemp -d "$RUNNER_TEMP/duo.XXXXXXXX")
mkdir -p "$work"/{home,app,project}
{
  git rev-parse HEAD
  node --version
  npm --version
  uname -srmo
  sha256sum "$here"/*.{sh,mjs} "$here"/../{meter.mjs,install.sh} "$tool"/{prepare,serve}-model.sh
} > "$OUT/inputs.txt"
node --test "$here"/{controls,policy}.test.mjs | tee "$OUT/controls.tap"
npm pack --ignore-scripts --silent --pack-destination "$OUT"
(cd "$OUT"; sha256sum *.tgz > SHA256SUMS)
cp "$here"/{live,judge,policy}.mjs "$here"/../meter.mjs "$work/app/"
(
  cd "$work/app"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-save --no-audit --no-fund "$OUT"/*.tgz
)
source "$here/../install.sh"
install_agentkernel_client pi "$work/pi"
pi=$binary
install_agentkernel_client opencode "$work/opencode"
opencode=$binary
cd "$work/project"
left=$((810 - SECONDS))
(( left > 0 ))
timeout -k 5s "${left}s" bash "$tool/prepare-model.sh" "$work/model" "$OUT"
sudo -n /usr/bin/unshare --net /bin/bash -ec '
  /usr/sbin/ip link set lo up
  exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs "${@:3}"
' _ "$(id -u)" "$(id -g)" /usr/bin/env -i "HOME=$work/home" "PATH=$PATH" CI=true GITHUB_ACTIONS=true \
  /usr/bin/time -o "$OUT/run.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
  timeout -k 5s 1200s bash "$tool/serve-model.sh" "$work/model" "$OUT" \
  bash -ec '
    status=0
    for sample in prior prior2 fresh; do
      mkdir "$1/$sample" "$2/$sample"
      node "$2/app/live.mjs" "$1/$sample" "$2/$sample" "$3" "$4" "$sample" || status=1
    done
    exit "$status"
  ' _ "$OUT" "$work" "$pi" "$opencode"
cd "$work/app"
for sample in prior prior2 fresh; do
  node --input-type=module -e 'import { inspect } from "./judge.mjs"; console.log(JSON.stringify(inspect(process.argv[1])))' \
    "$OUT/$sample" | tee "$OUT/$sample/verdict.json"
  (cd "$OUT/$sample"; sha256sum request.json lifecycle.jsonl trace.jsonl final.json verdict.json \
    {draft,review,repair,verify}{.meter.jsonl,.reply.json,.json} > observations.sha256)
done
