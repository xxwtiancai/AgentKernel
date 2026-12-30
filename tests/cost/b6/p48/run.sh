#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${OUT:?}"
here=$(cd "$(dirname "$0")" && pwd)
sha=dcb4fef325768262b8dce60ebab966f2d3714c7a
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$sha" ]]
git -C "$HOST_SRC" diff --quiet HEAD --
work=$(mktemp -d "$RUNNER_TEMP/p48.XXXXXXXX")
mkdir "$work/app" "$work/home" "$OUT"
{
  git rev-parse HEAD
  echo "$sha"
  echo "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
  echo "$ImageOS $ImageVersion"
  node --version
  uname -srmo
  uptime
  nproc
  free -k
  df -Pk "$work"
  sha256sum "$here"/*.{mjs,sh}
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
cp "$here"/*.{mjs,sh} "$OUT/"
node --test "$here/controls.test.mjs" | tee "$OUT/controls.tap"
cp "$here"/{inputs,record}.mjs "$work/app/"
cp "$here/native.mjs" "$work/app/subject.mjs"
cp "$HOST_SRC"/{LICENSE,package.json,src/scheduler/scheduler.ts} "$work/app/"
cmp "$HOST_SRC/src/scheduler/scheduler.ts" "$work/app/scheduler.ts"
{
  wc -c "$work/app"/{scheduler.ts,package.json}
  awk 'NF && !/^[[:space:]]*\/\// {count++} END {print "comparison binding lines",count}' "$here/native.mjs"
  echo 'Installed dependencies for direct source observation: 0'
} > "$OUT/cost.txt"
runner=$(command -v node)
uid=$(id -u)
gid=$(id -g)
rss=$(awk '/^MemAvailable:/ {print int($2*0.75)}' /proc/meminfo)
export RSS_LIMIT_KIB=$(( rss < 10485760 ? rss : 10485760 ))
echo "maxRSSKiB=$RSS_LIMIT_KIB" >> "$OUT/environment.txt"
cd "$work/app"
for n in {1..6}; do
  [[ $(df -Pk "$work" | awk 'NR == 2 {print $4}') -gt 2097152 ]]
  status=0
  sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$uid" --regid="$gid" --clear-groups --no-new-privs \
    /usr/bin/env -i HOME="$work/home" PATH=/usr/bin:/bin GITHUB_ACTIONS=true \
    /usr/bin/time -o "$OUT/$n.time" -f '{"seconds":%e,"user":%U,"system":%S,"maxRSSKiB":%M,"exit":%x}' \
    timeout -k 2s 80s "$runner" --max-old-space-size=256 --experimental-transform-types \
      --permission --allow-fs-read="$work/app" record.mjs > "$OUT/$n.jsonl" 2> "$OUT/$n.stderr" || status=$?
  echo "$n $status" >> "$OUT/exits.txt"
done
git -C "$HOST_SRC" diff --quiet HEAD --
status=0
node "$here/report.mjs" "$OUT" || status=$?
(cd "$OUT"; sha256sum *.json *.jsonl *.time *.stderr *.mjs *.sh *.txt *.tap upstream.patch > SHA256SUMS)
exit "$status"
