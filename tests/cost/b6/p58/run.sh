#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${OUT:?}"
here=$(cd "$(dirname "$0")" && pwd)
pin=c5896f350e5751bf2a9f95f9b4a4379379635393
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$pin" ]]
git -C "$HOST_SRC" diff --quiet HEAD --
work=$(mktemp -d "$RUNNER_TEMP/p58.XXXXXXXX")
mkdir "$work"/{app,home} "$OUT"
{
  git rev-parse HEAD
  echo "$pin"
  echo "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
  echo "$ImageOS $ImageVersion"
  uname -srmo
  node --version
  npm --version
  free -k
  df -Pk "$work"
  sha256sum "$here"/*.{mjs,sh}
  cd "$HOST_SRC"
  sha256sum -c <<'CHECKS'
4780a6e9d4b2213784027092b8f305d49059728495fab1ddb93f3c6fb8b283c7  LICENSE
55fea2a59a1ace8092fabb0f7d09d30bad58a54129155b8fab623fcec9141d69  package.json
ec717e40a1aa401510974284312aa78271a23d3aecc56fef0623cbd31c6742c4  package-lock.json
eea9b73c99e36e35d2afca6fb313899ebb214840beedad7a67ec07d880857f1b  tsconfig.base.json
461899ec5dbcdb81c659a4fedacb39458a596a0ac7e8f56259625e28b316239e  packages/ai/package.json
7443d96e2396eba743a7de9136485a31865d9362699627b450d61037c6dea23b  packages/ai/tsconfig.build.json
ab76aa31ac5ff60e580c1a71e6eac8f282c0bc6d65df283f70b40529c77e001d  packages/ai/src/index.ts
9fd32d92a6a8c7ae84774837254b8e0c5ee048ff18d78e5b4a4535eacb37761b  packages/ai/src/models.ts
62963d1abaf615612ac316eb5f6ad437625ffbbcab524b4f09c1f0827f1898be  packages/durable/package.json
a71180a69e8d9225ccdba50f8eb7e908a3454b6b537657ba18a964d891f29e1c  packages/durable/src/storage/sqlite/node.ts
8a44f268c9822f943f146ab83947e9a7150da80a92eb133021cf76a77ba270d9  packages/durable/src/harness/submissions.ts
4f6835bc86ecebbfb76e964e91b4ad1d04f0730de960ededcef561d4728b8e1d  packages/durable/test/examples/22-subagent-background.ts
d887e2c590bccfb8f6a7eb08b0733f3ad01e9c31c7cec9bbb0ef534e70df4cfb  packages/durable/src/harness/harness.ts
CHECKS
  jq -e '.name == "@earendil-works/pi-durable" and .version == "1.12.0" and .license == "MIT"' packages/durable/package.json
  jq -e '.name == "@earendil-works/pi-ai" and .version == "1.12.0" and .license == "MIT"
    and .exports["./models"].import == "./dist/models.js"' packages/ai/package.json
  sha256sum LICENSE package-lock.json packages/durable/{package.json,src/harness/{submissions,harness}.ts}
} | tee "$OUT/environment.txt"
node --test --test-reporter=tap "$here/controls.test.mjs" | tee "$OUT/controls.tap"
git -C "$HOST_SRC" archive "$pin" | tar -xf - -C "$work/app"
cp "$here/native.mjs" "$work/app/"
cp "$here"/{judge,observe}.mjs "$work/"
(
  cd "$work/app"
  /usr/bin/time -o "$OUT/install.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout -k 5s 480s npm ci --workspace=@earendil-works/pi-durable --include-workspace-root \
      --include=dev --ignore-scripts --no-audit --no-fund
  cmp package-lock.json "$HOST_SRC/package-lock.json"
  test "$(realpath node_modules/@earendil-works/pi-durable)" = "$work/app/packages/durable"
  test "$(realpath node_modules/@earendil-works/pi-ai)" = "$work/app/packages/ai"
  jq -e '.version == "7.1.1-rc"' node_modules/typescript/package.json
  # Only pi-ai lacks a source export. Emit its JS with the upstream compiler and tsconfig.
  # The provider-free core does not need the separately hydrated provider catalogs.
  sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$(id -u)" --regid="$(id -g)" \
    --clear-groups --no-new-privs /usr/bin/env -i HOME="$work/home" PATH="$PATH" CI=true \
    /usr/bin/time -o "$OUT/emit.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout -k 5s 120s node_modules/.bin/tsc -p packages/ai/tsconfig.build.json --noCheck
  sha256sum packages/ai/dist/{index,models,session-resources}.js > "$OUT/emitted.sha256"
  git -C "$HOST_SRC" ls-files -z packages/durable/src packages/ai/src | xargs -0 sha256sum > "$OUT/native.sha256"
  (cd "$HOST_SRC"; sha256sum --quiet -c "$OUT/native.sha256")
  du -sk node_modules packages/durable/src packages/ai/dist > "$OUT/installed-kib.txt"
)
git -C "$HOST_SRC" diff --binary HEAD -- > "$OUT/upstream.patch"
{
  echo "upstream-added-lines $(wc -l < "$OUT/upstream.patch")"
  awk 'NF && !/^[[:space:]]*\/\// {n++} END {print "application-and-observation-lines",n}' "$here/native.mjs"
  wc -c "$here"/*.mjs
} > "$OUT/cost.txt"
[[ $(df -Pk "$work" | awk 'NR == 2 {print $4}') -gt 2097152 ]]
rss=$(awk '/^MemAvailable:/ {print int($2*0.75)}' /proc/meminfo)
cap=$((rss < 10485760 ? rss : 10485760))
echo "maxRSSKiB=$cap" >> "$OUT/environment.txt"
status=0
sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$(id -u)" --regid="$(id -g)" \
  --clear-groups --no-new-privs /usr/bin/env -i HOME="$work/home" PATH=/usr/bin:/bin GITHUB_ACTIONS=true \
  /usr/bin/time -o "$OUT/run.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
  timeout -k 5s 300s "$(command -v node)" "$work/observe.mjs" "$work/app" "$OUT" || status=$?
[[ $(sed -E 's/^.*maxRSSKiB=([0-9]+).*$/\1/' "$OUT/run.time") -le $cap ]] || status=1
git -C "$HOST_SRC" diff --quiet HEAD --
(cd "$OUT"; find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
exit "$status"
