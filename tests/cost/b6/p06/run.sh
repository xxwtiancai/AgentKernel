#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
[[ $(id -u) != 0 && $(uname -m) == x86_64 ]]
: "${HOST_SRC:?}" "${RUNNER_TEMP:?}" "${OUT:?}"
here=$(cd "$(dirname "$0")" && pwd)
pin=77238646834926a445f21f1bb31efbb440215194
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$pin" ]]
git -C "$HOST_SRC" diff --quiet HEAD --
work=$(mktemp -d "$RUNNER_TEMP/p06.XXXXXXXX")
mkdir "$work"/{app,home,profiles} "$OUT"
{
  git rev-parse HEAD
  echo "$pin"
  echo "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
  echo "$ImageOS $ImageVersion"
  node --version
  npm --version
  uname -srmo
  uptime
  nproc
  free -k
  df -Pk "$work"
  sha256sum "$here"/*
  cd "$HOST_SRC"
  while read -r hash file; do
    [[ $(git hash-object "$file") == "$hash" ]]
    sha256sum "$file"
  done < "$here/source-blobs.txt"
  grep -Fx 'MIT License' LICENSE
  grep -F 'Copyright (c) 2025 Bohdan Triapitsyn' LICENSE
  jq -e '.license == "MIT" and .version == "2.12.1"' package.json
  jq -e '.version == "2.12.1" and .dependencies.zod == "4.6.7" and .dependencies.ws == "8.23.3"' packages/web/package.json
} | tee "$OUT/environment.txt"
node --test --test-reporter=tap "$here/controls.test.mjs" | tee "$OUT/controls.tap"
git -C "$HOST_SRC" diff --binary HEAD -- > "$OUT/upstream.patch"
git -C "$HOST_SRC" archive "$pin" LICENSE packages/web/server/lib | tar xf - -C "$work/app"
cp "$here"/{native,receiver}.mjs "$work/app/"
cp "$here"/{observe,judge}.mjs "$work/"
(
  cd "$work/app"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --ignore-scripts --no-save --no-fund --no-audit zod@4.6.7 ws@8.23.3 @esbuild/linux-x64@0.28.2
  for dep in zod ws @esbuild/linux-x64; do
    version=$(jq -er --arg dep "node_modules/$dep" '.packages[$dep].version' node_modules/.package-lock.json)
    hash=$(jq -er --arg dep "node_modules/$dep" '.packages[$dep].integrity' node_modules/.package-lock.json)
    [[ $hash == sha512-* ]]
    grep -F "\"$dep\": [\"$dep@$version\"" "$HOST_SRC/bun.lock" | grep -F "\"$hash\"" >> "$OUT/verified-tools.txt"
  done
  node_modules/@esbuild/linux-x64/bin/esbuild native.mjs --platform=node --target=node24 --format=esm \
    --bundle --packages=external --outfile=host.mjs --metafile="$OUT/build.json"
  sha256sum host.mjs node_modules/.package-lock.json >> "$OUT/environment.txt"
  jq -er '.inputs | keys[] | select(startswith("packages/"))' "$OUT/build.json" > "$OUT/loaded-files.txt"
  while read -r path; do
    cmp "$path" "$HOST_SRC/$path"
    sha256sum "$path" >> "$OUT/loaded.sha256"
  done < "$OUT/loaded-files.txt"
  grep -Fx 'packages/web/server/lib/pools/worker-access.ts' "$OUT/loaded-files.txt"
  grep -Fx 'packages/web/server/lib/pools/store.ts' "$OUT/loaded-files.txt"
  grep -Fx 'packages/web/server/lib/pools/messaging.ts' "$OUT/loaded-files.txt"
  wc -c host.mjs > "$OUT/bundle.txt"
)
{
  printf 'path\tcategory\tphysicalLines\tmaintainedLines\tbytes\n'
  echo -e 'upstream.patch\tproduction-addition\t0\t0\t0'
  for file in "$here"/*.mjs "$here/run.sh" .github/workflows/p06-origin.yml; do
    category=verification
    case "$file" in
      */native.mjs) category=binding ;;
      */receiver.mjs) category=shared-recipient ;;
      *.sh|*.yml) category=staging ;;
    esac
    printf '%s\t%s\t%s\t%s\t%s\n' "$(basename "$file")" "$category" "$(wc -l < "$file")" \
      "$(awk 'NF && !/^[[:space:]]*\/\// {n++} END {print n+0}' "$file")" "$(wc -c < "$file")"
  done
} > "$OUT/cost.tsv"
cd "$work"
[[ $(df -Pk . | awk 'NR == 2 {print $4}') -gt 2097152 ]]
status=0
sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$(id -u)" --regid="$(id -g)" \
  --clear-groups --no-new-privs /usr/bin/env -i HOME="$work/home" PATH=/usr/bin:/bin GITHUB_ACTIONS=true \
  /usr/bin/time -o "$OUT/whole.time" -f 'seconds=%e maxRSSKiB=%M user=%U sys=%S status=%x' \
  timeout -k 5s 240s "$(command -v node)" observe.mjs "$work/app" "$work/profiles" "$OUT" \
  > "$OUT/verdict.json" || status=$?
cat "$OUT/verdict.json"
git -C "$HOST_SRC" diff --quiet HEAD --
cd "$OUT"
find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
sha256sum --quiet -c SHA256SUMS
exit "$status"
