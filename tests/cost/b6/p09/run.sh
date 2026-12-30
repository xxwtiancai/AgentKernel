#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 && $(id -u) != 0 ]]
: "${RUNNER_TEMP:?}"
out="$RUNNER_TEMP/p09-independent"
work=$(mktemp -d "$RUNNER_TEMP/p09.XXXXXXXX")
here=tests/cost/b6/p09
mkdir "$out" "$work"/{app,home}
{
  git rev-parse HEAD
  uname -srmo
  node --version
  nproc
  uptime
  sha256sum "$here"/* .github/workflows/p09-origin.yml
} > "$out/environment.txt"
{
  printf 'file\tcategory\tphysicalLines\tmaintainedLines\tbytes\n'
  for file in "$here"/* .github/workflows/p09-origin.yml; do
    kind=verification
    case "$file" in
      */policy.mjs) kind=A1 ;;
      */consumer.mjs) kind=shared-business ;;
      */README.md) kind=documentation ;;
      */external.*) kind=external-observation ;;
    esac
    lines=$(awk '!/^[[:space:]]*($|\/\/|\/\*|\*)/ {n++} END {print n+0}' "$file")
    printf '%s\t%s\t%s\t%s\t%s\n' "$file" "$kind" "$(wc -l < "$file")" "$lines" "$(wc -c < "$file")"
  done
} > "$out/cost.tsv"
git diff --no-index --no-color /dev/null "$here/policy.mjs" > "$out/a1.patch" || [[ $? == 1 ]]
cp "$here"/{consumer,policy}.mjs "$work/app/"
cp "$here"/{controls.test.mjs,judge.mjs,observe.mjs,workload.json} "$work/"
cd "$work"
node --test --test-reporter=tap controls.test.mjs | tee "$out/controls.tap"
sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$(id -u)" --regid="$(id -g)" \
  --clear-groups --no-new-privs /usr/bin/env -i HOME="$work/home" PATH=/usr/bin:/bin GITHUB_ACTIONS=true \
  /usr/bin/time -o "$out/whole.time" -f 'seconds=%e maxRSSKiB=%M user=%U sys=%S status=%x' \
  timeout -k 5s 240s "$(command -v node)" observe.mjs "$work/app" "$out" | tee "$out/verdict.json"
cd "$out"
find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
sha256sum --quiet -c SHA256SUMS
