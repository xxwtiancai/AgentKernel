#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
: "${RUNNER_TEMP:?}" "${GITHUB_OUTPUT:?}" "${GITHUB_RUN_ID:?}" "${GITHUB_RUN_ATTEMPT:?}" "${GITHUB_SHA:?}"
role=${1:?}
run="$GITHUB_RUN_ID/$GITHUB_RUN_ATTEMPT/$GITHUB_SHA"
base=$RUNNER_TEMP
sdk=$base/transfer
app=$base/consumer
work=$base/$role
mkdir -p "$app" "$work" "$base/home"
case "$role" in
  dispatch)
    mkdir "$sdk"
    npm pack --ignore-scripts --json --pack-destination "$sdk" > "$sdk/package.json.log"
    (cd "$sdk" && sha256sum *.tgz > SHA256SUMS)
    SDK_DIGEST=$(cut -d ' ' -f1 "$sdk/SHA256SUMS")
    ;;
  receive|recover)
    : "${SDK_DIGEST:?}" "${ISSUER:?}"
    [[ "$ISSUER" =~ ^[0-9a-f]{64}$ ]]
    ;;
  *) exit 1 ;;
esac
[[ "$SDK_DIGEST" =~ ^[0-9a-f]{64}$ ]]
archives=("$sdk"/agentkernel-scheduler-*.tgz)
[[ ${#archives[@]} -eq 1 ]]
echo "$SDK_DIGEST  ${archives[0]}" | sha256sum --check
{
  git rev-parse HEAD
  echo "$run"
  node --version
  npm --version
  uname -srmo
  sha256sum tests/remote/* "${archives[0]}"
} > "$work/environment.txt"
cp tests/remote/*.mjs tests/remote/orders.tsv "$app"
cd "$app"
printf '%s\n' '{"private":true,"type":"module"}' > package.json
npm install --offline --ignore-scripts --no-audit --no-fund --no-save "${archives[0]}"
npm ls --all > "$work/dependencies.txt"

isolated() {
  sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$(id -u)" --regid="$(id -g)" \
    --clear-groups --no-new-privs /usr/bin/env -i PATH="$PATH" HOME="$base/home" CI=true GITHUB_ACTIONS=true \
    /usr/bin/time -o "$work/$1.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    timeout -k 5s 60s node "${@:2}"
}
isolated controls --test controls.test.mjs | tee "$work/controls.tap"
case "$role" in
  dispatch)
    isolated dispatch dispatch.mjs "$run" "$SDK_DIGEST" "$sdk" "$work"
    issuer=$(cat "$sdk/issuer.sha256")
    [[ "$issuer" =~ ^[0-9a-f]{64}$ ]]
    printf 'archive=%s\nissuer=%s\n' "$SDK_DIGEST" "$issuer" >> "$GITHUB_OUTPUT"
    ;;
  receive)
    isolated receive receive.mjs "$run" "$SDK_DIGEST" "$sdk" "$work" "$ISSUER"
    receiver=$(cat "$work/receiver.sha256")
    [[ "$receiver" =~ ^[0-9a-f]{64}$ ]]
    printf 'receiver=%s\n' "$receiver" >> "$GITHUB_OUTPUT"
    ;;
  recover)
    [[ "${RECEIVER:?}" =~ ^[0-9a-f]{64}$ ]]
    isolated recover recover.mjs "$run" "$SDK_DIGEST" "$sdk" "$base/dispatch" "$base/receive" \
      "$work" "$ISSUER" "$RECEIVER"
    ;;
esac
