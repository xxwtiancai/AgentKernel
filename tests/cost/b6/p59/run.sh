#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
[[ $(id -u) != 0 ]]
: "${RUNNER_TEMP:?}"
source_dir=tests/cost/b6/p59
out="$RUNNER_TEMP/p59-origin"
work=$(mktemp -d "$RUNNER_TEMP/post.XXXXXXXX")
mkdir "$out" "$work/app" "$work/home"
{
  git rev-parse HEAD
  echo '3efcb0dbcdc013af8b4b098a7b71d618d60f7fde'
  uname -srmo
  node --version
  uptime
  nproc
  sha256sum "$source_dir"/* .github/workflows/p59-origin.yml
} > "$out/environment.txt"
cp "$source_dir"/{mailbox,reader,dispatch}.mjs "$work/app/"
cp "$source_dir"/{judge.mjs,controls.test.mjs,observe.mjs,workload.json} "$work/"
cp "$source_dir/workload.json" "$out/"
git diff --no-index --no-color /dev/null "$source_dir/mailbox.mjs" > "$out/a1.patch" || [[ $? == 1 ]]
{
  printf 'file\tcategory\tphysicalLines\tmaintainedLines\tbytes\n'
  for file in "$source_dir"/* .github/workflows/p59-origin.yml; do
    category=verification
    case "$file" in
      */mailbox.mjs) category=A1 ;;
      */reader.mjs) category=shared-recipient ;;
      */dispatch.mjs) category=shared-instrumentation ;;
      */README.md) category=documentation ;;
    esac
    maintained=$(awk '!/^[[:space:]]*($|\/\/|\/\*|\*)/ {n++} END {print n+0}' "$file")
    printf '%s\t%s\t%s\t%s\t%s\n' "$file" "$category" "$(wc -l < "$file")" "$maintained" "$(wc -c < "$file")"
  done
} > "$out/cost.tsv"
cd "$work"
node --test --test-reporter=tap controls.test.mjs | tee "$out/controls.tap"
sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$(id -u)" --regid="$(id -g)" \
  --clear-groups --no-new-privs /usr/bin/env -i HOME="$work/home" PATH=/usr/bin:/bin GITHUB_ACTIONS=true \
  /usr/bin/time -o "$out/whole.time" -f 'seconds=%e maxRSSKiB=%M user=%U sys=%S status=%x' \
  timeout -k 5s 240s "$(command -v node)" observe.mjs "$work/app" "$out" | tee "$out/verdict.json"
cd "$out"
find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
sha256sum --quiet -c SHA256SUMS
