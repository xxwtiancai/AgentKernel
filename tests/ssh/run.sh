#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
: "${RUNNER_TEMP:?}"
[[ $(id -u) != 0 ]]
for program in /usr/{bin/ssh,bin/ssh-keygen,sbin/sshd,bin/unshare,bin/setpriv,sbin/ip}; do
  test -x "$program" || { echo "Missing preinstalled $program" >&2; exit 1; }
done
fixture=$(mktemp -d "$RUNNER_TEMP/ssh.XXXXXXXX")
out=$RUNNER_TEMP/ssh-results
mkdir "$out" "$fixture"/{app,keys}
{
  git rev-parse HEAD
  node --version
  /usr/bin/ssh -V 2>&1
  uname -srmo
  sha256sum packages/protocols/ssh.js packages/store/remote.js tests/ssh/* tests/remote/orders.tsv
} > "$out/environment.txt"
npm pack --ignore-scripts --json --pack-destination "$out" > "$out/sdk.json"
(cd "$out" && sha256sum *.tgz > SHA256SUMS)
cp tests/ssh/*.mjs tests/remote/orders.tsv "$fixture/app/"
(
  cd "$fixture/app"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --no-audit --no-fund --ignore-scripts --no-save "$out"/*.tgz
  node --test contract.test.mjs | tee "$out/controls.tap"
)
ssh-keygen -q -t ed25519 -N '' -C fixture -f "$fixture/keys/client"
trap 'rm -f "$fixture/keys/client"' EXIT
sudo -n /usr/bin/unshare --mount --net --pid --fork --kill-child --mount-proc \
  /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin GITHUB_ACTIONS=true \
  /bin/bash tests/ssh/isolate.sh "$fixture" "$(realpath "$(command -v node)")" "$(id -u)" "$(id -g)" "$out"
node "$fixture/app/judge.mjs" "$out" | tee "$out/verdict.json"
