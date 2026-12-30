#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(uname -m) == x86_64 && $(id -u) != 0 ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}"
here=$(cd "$(dirname "$0")" && pwd)
pin=07f3daad4adea779d4f2a57cd8beccf6bc5917c3
out="$RUNNER_TEMP/p09-external"
work=$(mktemp -d "$RUNNER_TEMP/xum.XXXXXXXX")
mkdir "$out" "$work"/{bin,home,logs}
python3 -I "$here/external.py" | tee "$out/controls.txt"
git rev-parse HEAD > "$out/environment.txt"
cd "$HOST_SRC"
[[ $(git rev-parse HEAD) == "$pin" ]]
git diff --quiet HEAD --
check() {
  [[ $(git hash-object -- "$1") == "$2" ]]
  sha256sum "$1" >> "$out/environment.txt"
}
{
  git rev-parse HEAD
  uname -srmo
  jq -e '.license == "AGPL-3.0-only" and .packageManager == "bun@1.4.3"' package.json
} >> "$out/environment.txt"
check package.json 009bde4ff1c0ae7c7baf655b52f7a5b811383376
check LICENSE 0ad25db4bd1d86c452db3f9602ccdbe172438f52
check bun.lock b0af127971b3cfe2cdda4e8997a9ee117267670f
check bunfig.toml d7ca89242c0dcfb9572a7387f585f16ad7624dc1
prefix=src/node/services/taskService
check "$prefix.settlementReceipts.test.ts" 41646bf0b004ae2d601fdee4ef50b64e2d046a8a
check "$prefix.parallelSlotPlace.test.ts" d68c583c1053ccbce6d129f4954b1acf59031ade
check "$prefix.workspaceTurnQueue.test.ts" 6535d1c2f6984b88919ba84661d967e257d948f0
check "$prefix.waitForAgentReport.test.ts" d0979116943fbc4ef87ff7eb6233e7513a2f78b1
# The isolated host's own pinned package manager, never a dependency of the consumer.
url=https://registry.npmjs.org/@oven/bun-linux-x64/-/bun-linux-x64-1.4.3.tgz
curl --fail --silent --show-error --proto '=https' --retry 2 --connect-timeout 15 --max-time 160 \
  --max-filesize 134217728 "$url" -o "$work/bun.tgz"
[[ $(openssl dgst -sha512 -binary "$work/bun.tgz" | openssl base64 -A) == \
  RArgnpjeXjaGzjp5h7Rs89cUYJutO8IyqR3itE8OBaBzEt8KNm2jp/YozxBHq4eFovwrQLryeSwTAcmiT+zcoA== ]]
tar -xOzf "$work/bun.tgz" package/bin/bun > "$work/bin/bun"
chmod 0700 "$work/bin/bun"
clean=(/usr/bin/env -i "PATH=$work/bin:/usr/bin:/bin" "HOME=$work/home" CI=true DO_NOT_TRACK=1)
[[ $("${clean[@]}" bun --version | tee -a "$out/environment.txt") == 1.4.3 ]]
[[ $(df -Pk "$work" | awk 'NR==2 {print $4}') -gt 4194304 ]]
timeout -k 5s 540s "${clean[@]}" bun install --frozen-lockfile --ignore-scripts \
  > "$work/logs/install.txt" 2>&1 || { echo "Frozen host installation failed"; exit 1; }
git diff --quiet HEAD --
[[ $(df -Pk "$work" | awk 'NR==2 {print $4}') -gt 2097152 ]]
failure=0
for name in settlementReceipts parallelSlotPlace workspaceTurnQueue waitForAgentReport; do
  status=0
  report="$work/logs/$name.xml"
  sudo -n /usr/bin/unshare --net --pid --fork --kill-child --mount-proc \
    /usr/bin/setpriv --reuid="$(id -u)" --regid="$(id -g)" --clear-groups --no-new-privs \
    "${clean[@]}" /usr/bin/time -o "$out/$name.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout -k 5s 150s bun test "./$prefix.$name.test.ts" --reporter=junit --reporter-outfile="$report" \
    > "$work/logs/$name.out" 2>&1 || status=$?
  printf '%s\t%s\n' "$name" "$status" >> "$out/process.tsv"
  if [[ -f $report && ! -L $report ]]; then
    python3 -I "$here/external.py" "$report" "$name" "$status" >> "$out/suites.jsonl" || failure=1
  else
    failure=1
  fi
  if ((status)); then
    grep -Eo 'Cannot find (module|package)|MODULE_NOT_FOUND|ENOENT|EACCES|ERR_[A-Z_]+|[A-Za-z]+Error|[[:digit:]]+ fail' \
      "$work/logs/$name.out" | sort | uniq -c | head -20 > "$out/$name.issues" || true
    failure=1
  fi
done
git diff --quiet HEAD --
(cd "$out"; sha256sum *.time *.txt *.jsonl process.tsv > SHA256SUMS)
exit "$failure"
