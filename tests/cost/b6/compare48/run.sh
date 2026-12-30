#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${OUT:?}"
here=$(cd "$(dirname "$0")" && pwd)
native=tests/cost/b6/p48
base=1d7508faf07b94690811f6bd40d32c12f3982898
upstream=dcb4fef325768262b8dce60ebab966f2d3714c7a
work=$(mktemp -d "$RUNNER_TEMP/p48-compare.XXXXXXXX")
mkdir "$work"/{A,B,home} "$OUT" "$OUT"/{common,binding}
git diff --exit-code "$base" -- "$native"
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$upstream" ]]
git -C "$HOST_SRC" diff --quiet HEAD --
{
  git rev-parse HEAD
  echo "$base"
  echo "$upstream"
  echo "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
  echo "A0 https://github.com/xxwtiancai/AgentKernel/actions/runs/52860558834"
  echo "$ImageOS $ImageVersion"
  node --version
  npm --version
  uname -srmo
  uptime
  nproc
  free -k
  df -Pk "$work"
  sha256sum "$here"/* .github/workflows/p48-compare.yml
  (cd "$native"; sha256sum -c "$here/frozen.sha256")
  cd "$HOST_SRC"
  sha256sum -c <<'CHECKS'
897c99309a8961080b869ee61eb6ea045d137a7bf513446741f0a7696755f40d  LICENSE
f5f97a3a3071b922f4f5082c58f934b29ea9c7eb86a647b60742bf17a9ee3065  package.json
b3a2e257b006801157b56ee78ec18b2db981246eeac8d86ae70ad186c52985ab  src/scheduler/scheduler.ts
75210a18992ce6e54e4d2d02695ca3ff9b999e5d54b000fbf094414340b79514  src/index.ts
CHECKS
  sha256sum LICENSE package.json src/scheduler/scheduler.ts src/index.ts
  jq -e '.name == "@rlaope/agentbox" and .version == "1.1.0" and .license == "MIT"
    and (.dependencies // {} | length) == 0' package.json
} | tee "$OUT/environment.txt"
git -C "$HOST_SRC" diff --binary HEAD -- > "$OUT/upstream.patch"
git diff --binary "$base" HEAD -- packages/scheduler/scheduler.js packages/agentkernel/{node.js,index.d.ts} > "$OUT/sdk.patch"
cp "$native"/{controls.test,inputs,record,judge,native}.mjs "$here/frozen.sha256" "$OUT/common/"
cp "$here"/{candidate.mjs,consumer.json} "$OUT/binding/"
node --test "$native/controls.test.mjs" "$here/pairing.test.mjs" | tee "$OUT/controls.tap"

cp "$HOST_SRC"/{LICENSE,package.json,src/scheduler/scheduler.ts} "$work/A/"
cmp "$HOST_SRC/src/scheduler/scheduler.ts" "$work/A/scheduler.ts"
cp "$native/native.mjs" "$work/A/subject.mjs"
cmp "$native/native.mjs" "$work/A/subject.mjs"
cp "$here/candidate.mjs" "$work/B/subject.mjs"
cmp "$here/candidate.mjs" "$work/B/subject.mjs"
cp "$here/consumer.json" "$work/B/package.json"
for side in A B; do
  cp "$native"/{inputs,record}.mjs "$work/$side/"
  cmp "$native/inputs.mjs" "$work/$side/inputs.mjs"
  cmp "$native/record.mjs" "$work/$side/record.mjs"
done
npm pack --ignore-scripts --json --pack-destination "$OUT" > "$OUT/package.json.log"
cp "$OUT"/*.tgz "$work/candidate.tgz"
jq -er .version package.json > "$OUT/candidate-version.txt"
(
  cd "$work/B"
  /usr/bin/time -o "$OUT/install.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    npm install --ignore-scripts --offline --no-audit --no-fund
  npm ls --all > "$OUT/dependencies.txt"
  cp package-lock.json "$OUT/"
  sdk=node_modules/agentkernel-scheduler
  test ! -L "$sdk"
  jq -e --arg v "$(cat "$OUT/candidate-version.txt")" \
    '.name == "agentkernel-scheduler" and .version == $v and (.dependencies // {} | length) == 0' "$sdk/package.json"
)
for file in packages/scheduler/scheduler.js packages/agentkernel/{node.js,index.d.ts}; do
  cmp "$file" "$work/B/node_modules/agentkernel-scheduler/$file"
done
bash "$here/cost.sh" "$work" > "$OUT/cost.tsv"

runner=$(command -v node)
uid=$(id -u)
gid=$(id -g)
rss=$(awk '/^MemAvailable:/ {print int($2*0.75)}' /proc/meminfo)
export RSS_LIMIT_KIB=$(( rss < 10485760 ? rss : 10485760 ))
echo "maxRSSKiB=$RSS_LIMIT_KIB" >> "$OUT/environment.txt"
for n in {1..6}; do
  order=(A B)
  if (( n % 2 == 0 )); then order=(B A); fi
  for side in "${order[@]}"; do
    [[ $(df -Pk "$work" | awk 'NR == 2 {print $4}') -gt 2097152 ]]
    status=0
    stem=$OUT/$n-$side
    cd "$work/$side"
    sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$uid" --regid="$gid" --clear-groups --no-new-privs \
      /usr/bin/env -i HOME="$work/home" PATH=/usr/bin:/bin GITHUB_ACTIONS=true \
      /usr/bin/time -q -o "$stem.time" -f '{"seconds":%e,"user":%U,"system":%S,"maxRSSKiB":%M,"exit":%x}' \
      timeout -k 2s 80s "$runner" --max-old-space-size=256 --experimental-transform-types \
        --permission --allow-fs-read="$work/$side" record.mjs > "$stem.jsonl" 2> "$stem.stderr" || status=$?
    echo "$n $side $status" >> "$OUT/order.txt"
  done
done
git -C "$HOST_SRC" diff --quiet HEAD --
status=0
node "$here/compare.mjs" "$OUT" || status=$?
cd "$OUT"
find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
sha256sum --quiet -c SHA256SUMS
exit "$status"
