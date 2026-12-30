#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
[[ $(id -u) != 0 ]]
: "${RUNNER_TEMP:?}"
here=tests/cost/b6/compare59
control=tests/cost/b6/p59
common=tests/cost/b6/compare48
base=fb12029ff09f724b6a766069c74186302ebfdff1
out="$RUNNER_TEMP/p59-comparison"
work=$(mktemp -d "$RUNNER_TEMP/mail.XXXXXXXX")
mkdir -m 0700 "$work"/{A,B,observer,home} "$out" "$out"/{common,binding}
git diff --exit-code "$base" -- "$control" .github/workflows/p59-origin.yml
{
  git rev-parse HEAD
  echo "$base"
  echo "A1 https://github.com/xxwtiancai/AgentKernel/actions/runs/52860827923"
  echo "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
  echo "$ImageOS $ImageVersion"
  node --version
  npm --version
  uname -srmo
  uptime
  nproc
  free -k
  df -Pk "$work"
  sha256sum "$here"/* "$common"/{consumer.json,pairing*.mjs} .github/workflows/p59-compare.yml
  sha256sum -c "$here/frozen.sha256"
} | tee "$out/environment.txt"
cp "$control"/* "$here/frozen.sha256" "$out/common/"
cp "$here/candidate.mjs" "$common/consumer.json" "$out/binding/"
node --test --test-reporter=tap "$control/controls.test.mjs" "$common/pairing.test.mjs" "$here/compare.test.mjs" \
  | tee "$out/controls.tap"

cp "$control"/{observe.mjs,judge.mjs,workload.json} "$work/observer/"
cp "$control/mailbox.mjs" "$work/A/"
cp "$here/candidate.mjs" "$work/B/mailbox.mjs"
cp "$common/consumer.json" "$work/B/package.json"
for arm in A B; do
  cp "$control"/{reader,dispatch}.mjs "$work/$arm/"
  cmp "$control/reader.mjs" "$work/$arm/reader.mjs"
  cmp "$control/dispatch.mjs" "$work/$arm/dispatch.mjs"
done
cmp "$control/mailbox.mjs" "$work/A/mailbox.mjs"
cmp "$here/candidate.mjs" "$work/B/mailbox.mjs"
for file in observe.mjs judge.mjs workload.json; do cmp "$control/$file" "$work/observer/$file"; done
git diff --no-index --no-color /dev/null "$control/mailbox.mjs" > "$out/a1.patch" || [[ $? == 1 ]]
git diff --no-index --no-color "$control/mailbox.mjs" "$here/candidate.mjs" > "$out/binding.patch" || [[ $? == 1 ]]
git diff --binary "$base" HEAD -- packages/workspace/maildir.js packages/agentkernel/maildir.d.ts \
  packages/core/{graph,wire}.js package.json > "$out/sdk.patch"
npm pack --ignore-scripts --json --pack-destination "$out" > "$out/package.json.log"
cp "$out"/*.tgz "$work/candidate.tgz"
cmp "$out"/*.tgz "$work/candidate.tgz"
jq -er .version package.json > "$out/candidate-version.txt"
(
  cd "$work/B"
  /usr/bin/time -o "$out/install.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    npm install --offline --ignore-scripts --no-audit --no-fund
  npm ls --all > "$out/dependencies.txt"
  cp package-lock.json "$out/"
  sdk=node_modules/agentkernel-scheduler
  test ! -L "$sdk"
  jq -e --arg version "$(cat "$out/candidate-version.txt")" \
    '.name == "agentkernel-scheduler" and .version == $version and
     (.dependencies // {} | length) == 0' "$sdk/package.json"
  node --input-type=module -e '
    import assert from "node:assert/strict";
    import { pathToFileURL } from "node:url";
    assert.equal(import.meta.resolve("agentkernel-scheduler/maildir"),
      pathToFileURL("node_modules/agentkernel-scheduler/packages/workspace/maildir.js").href);
  '
)
for file in packages/workspace/maildir.js packages/agentkernel/maildir.d.ts packages/core/{graph,wire}.js; do
  cmp "$file" "$work/B/node_modules/agentkernel-scheduler/$file"
done
bash "$here/cost.sh" "$work" "$out" > "$out/cost.tsv"

runner=$(command -v node)
uid=$(id -u)
gid=$(id -g)
available=$(awk '/^MemAvailable:/ {print int($2*0.75)}' /proc/meminfo)
export RSS_LIMIT_KIB=$((available < 10485760 ? available : 10485760))
echo "maxRSSKiB=$RSS_LIMIT_KIB" >> "$out/environment.txt"
for n in {1..6}; do
  order=(A B)
  if (( n % 2 == 0 )); then order=(B A); fi
  for arm in "${order[@]}"; do
    [[ $(df -Pk "$work" | awk 'NR == 2 {print $4}') -gt 2097152 ]]
    trial="$out/$n-$arm"
    mkdir -m 0700 "$trial"
    status=0
    sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$uid" --regid="$gid" \
      --clear-groups --no-new-privs /usr/bin/env -i HOME="$work/home" PATH=/usr/bin:/bin GITHUB_ACTIONS=true \
      /bin/sh -ec 'umask 077; exec "$@"' _ \
      /usr/bin/time -q -o "$trial/whole.time" -f '{"seconds":%e,"user":%U,"system":%S,"maxRSSKiB":%M,"exit":%x}' \
      timeout -k 5s 240s "$runner" "$work/observer/observe.mjs" "$work/$arm" "$trial" \
      > "$trial/report.json" 2> "$trial/stderr.txt" || status=$?
    echo "$n $arm $status" >> "$out/order.txt"
  done
done
status=0
node "$here/compare.mjs" "$out" || status=$?
cd "$out"
find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
sha256sum --quiet -c SHA256SUMS
exit "$status"
