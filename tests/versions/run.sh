#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
: "${RUNNER_TEMP:?}"
previous=810b835e5de3c00b555e66cdce1ff56e5c55d2c2
digest=867a99060f34d47ac3a0126ae11564c686e5a2de98a47abfe78531498d557623
out="$RUNNER_TEMP/versions"
work=$(mktemp -d "$RUNNER_TEMP/mixed.XXXXXXXX")
mkdir "$out" "$work"/{previous,current,source}
# Reproduce GitHub checkout modes inside the private temporary directory.
(umask 022; git archive "$previous" | tar -xf - -C "$work/source")
{
  git rev-parse HEAD
  echo "$previous"
  node --version
  npm --version
  uname -srmo
  echo "$ImageOS $ImageVersion"
  sha256sum tests/versions/*.{mjs,sh}
} > "$out/environment.txt"
current=$(jq -er .version package.json)
[[ $current != 0.2.0-g5.15 ]]
(cd "$work/source" && npm pack --silent --ignore-scripts --pack-destination "$out")
(cd "$out" && echo "$digest  agentkernel-scheduler-0.2.0-g5.15.tgz" | sha256sum -c -)
npm pack --silent --ignore-scripts --pack-destination "$out"
(cd "$out" && sha256sum *.tgz > SHA256SUMS)
for release in previous current; do
  version=$current
  if [[ $release == previous ]]; then version=0.2.0-g5.15; fi
  cp tests/versions/consumer.mjs "$work/$release/"
  (
    cd "$work/$release"
    printf '%s\n' '{"private":true,"type":"module"}' > package.json
    npm install --offline --no-save --no-audit --no-fund --ignore-scripts "$out/agentkernel-scheduler-$version.tgz"
    npm ls --all > "$out/$release.txt"
    test "$(jq -er .version node_modules/agentkernel-scheduler/package.json)" == "$version"
    test ! -L node_modules/agentkernel-scheduler
  )
done
cp tests/versions/{controls.test,roundtrip.test,receiver,judge}.mjs "$work/"
cd "$work"
node --test --test-reporter=tap controls.test.mjs | tee "$out/controls.tap"
env -i PATH="$PATH" GITHUB_ACTIONS=true CONSUMERS="$work" OUT="$out" CURRENT_VERSION="$current" \
  /usr/bin/time -o "$out/roundtrip.time" -f 'seconds=%e maxRSSKiB=%M status=%x' \
  timeout -k 5s 240s node --test --test-reporter=tap roundtrip.test.mjs | tee "$out/roundtrip.tap"
(cd "$out" && sha256sum */{confirmed.jsonl,calls.jsonl,host.sqlite,invoice.txt,mailbox.jsonl,versions.jsonl,verified.json} \
  interrupted-*/{interruptions.jsonl,*.fault} > observations.sha256)
