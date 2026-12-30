#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(id -u) != 0 && $(uname -m) == x86_64 ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}"
here=$(cd "$(dirname "$0")" && pwd)
pin=5069018864d5f07dd862dce5deceed63de5523da
out="$RUNNER_TEMP/p52-origin"
work=$(mktemp -d "$RUNNER_TEMP/p52.XXXXXXXX")
mkdir "$out" "$work/home"
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$pin" ]]
git -C "$HOST_SRC" diff --exit-code "$pin" -- > "$out/upstream.patch"
{
  git rev-parse HEAD
  echo "$pin"
  echo "$RUN_LINK"
  echo "$ImageOS $ImageVersion"
  uname -srmo
  uptime
  nproc
  free -k
  df -Pk "$work"
  python -VV
  python -I -B -c 'import sqlite3; print(sqlite3.sqlite_version)'
  sha256sum "$here"/* .github/workflows/p52-origin.yml
  cd "$HOST_SRC"
  sha256sum -c "$here/source.sha256"
  grep -F 'MIT License' LICENSE
  grep -Fx 'version = "1.3.6"' libs/langgraph/pyproject.toml
  grep -Fx 'version = "3.2.0"' libs/checkpoint-sqlite/pyproject.toml
} | tee "$out/environment.txt"
cp "$here"/{source.sha256,workload.json} "$out/"
python -B "$here/controls.py" 2>&1 | tee "$out/controls.log"
python -I -B "$here/locked.py" "$HOST_SRC/libs" > "$out/requirements.txt"
python -I -B -m venv "$work/env"
runner="$work/env/bin/python"
"$runner" -I -m pip --isolated install --disable-pip-version-check --no-cache-dir --no-deps \
  --require-hashes --only-binary=:all: --report "$work/install.json" -r "$out/requirements.txt"
jq '[.install[] | {name:.metadata.name, version:.metadata.version, digest:.download_info.archive_info.hashes.sha256}]' \
  "$work/install.json" > "$out/wheels.json"
"$runner" -I -m pip check
"$runner" -I -m pip freeze --all > "$out/dependencies.txt"
{
  printf 'category\tfile\tphysicalLines\tbytes\n'
  for path in "$here"/* .github/workflows/p52-origin.yml "$out/upstream.patch"; do
    category=verification
    case "$path" in
      */native.py) category=consumer ;;
      */upstream.patch) category=native-change ;;
      */README.md) category=documentation ;;
      */locked.py|*.sh|*.yml) category=setup ;;
    esac
    printf '%s\t%s\t%s\t%s\n' "$category" "$(basename "$path")" "$(wc -l < "$path")" "$(wc -c < "$path")"
  done
} > "$out/cost.tsv"
cp "$here"/{observe.py,native.py,judge.py,workload.json} "$work/"
cd "$work"
status=0
sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$(id -u)" --regid="$(id -g)" \
  --clear-groups --no-new-privs /usr/bin/env -i HOME="$work/home" PATH=/usr/bin:/bin GITHUB_ACTIONS=true \
  /usr/bin/time -o "$out/whole.time" -f 'seconds=%e maxRSSKiB=%M user=%U sys=%S exit=%x' \
  timeout -k 5s 290s "$runner" -B observe.py "$HOST_SRC/libs" "$out" || status=$?
git -C "$HOST_SRC" diff --exit-code "$pin" --
cd "$out"
find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
sha256sum --quiet -c SHA256SUMS
exit "$status"
