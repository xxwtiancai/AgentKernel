#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.* ]]
: "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${RUNNER_TEMP:?}" "${OUT:?}"
here=$(cd "$(dirname "$0")" && pwd)
revision=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$revision" ]]
work=$(mktemp -d "$RUNNER_TEMP/g5-routing.XXXXXXXX")
mkdir -p "$work"/{host,consumer/origin} "$OUT"
git -C "$HOST_SRC" archive "$revision" | tar -x -C "$work/host"
cp -R "$here" "$work/consumer/origin/g5"
cp "$here/../../../licenses/Paseo-Apache-2.0.txt" "$work/consumer/origin/g5/PASEO-LICENSE.txt"
cp "$here/../"{orca.mjs,ORCA-LICENSE.txt} "$work/consumer/origin/"
cd "$work/host"
{
  echo "$revision"
  node --version
  npm --version
  jq -e '.name == "@getpaseo/workflows" and .version == "0.5.0" and .license == "Apache-2.0"' packages/workflows/package.json
  sha256sum package-lock.json packages/workflows/package.json "$KERNEL_TGZ" "$here"/*.{mjs,json,sh}
  sha256sum -c <<'HASHES'
79d5aedce6aa0adc547336dc1bd34c5cc9308ba110fac7079ed97515ee573ad3  packages/workflows/LICENSE
873c27a480c810ca3c114f769b390adcfca1ab3b91eec81f3edd69a19f3515e5  packages/workflows/src/ir.ts
6f1c05631f1a20effc4a66457e2beb4bfdc9233a5b385e28e4cbaf26026c9ea5  packages/workflows/src/internal/machine.ts
22c69cda365778db0196532c0bf7bbe31daba98eb4f7bb0bd4e6657d51649a98  packages/workflows/src/internal/routes.ts
HASHES
  cmp packages/workflows/LICENSE "$work/consumer/origin/g5/PASEO-LICENSE.txt"
} | tee "$OUT/routing-sources.txt"
node --test "$work/consumer/origin/g5/controls.test.mjs" | tee "$OUT/routing-controls.tap"
{
  echo '// Test reference extracted from Paseo 45e16b0b. See PASEO-LICENSE.txt.'
  sed -n '4,20p' packages/workflows/src/internal/routes.ts
  sed -n '63,154p' packages/workflows/src/internal/machine.ts
} > "$work/consumer/origin/g5/reference.mts"
timeout 15m npm ci --workspace=@getpaseo/workflows --include-workspace-root --ignore-scripts --no-fund --no-audit
timeout 5m npm run build:workflows
cd "$work/consumer"
printf '%s\n' '{"private":true,"type":"module"}' > package.json
npm install --offline --ignore-scripts --no-save --no-fund --no-audit "$KERNEL_TGZ"
mkdir -p node_modules/@getpaseo
ln -s "$work/host/packages/workflows" node_modules/@getpaseo/workflows
cmp node_modules/agentkernel-scheduler/tests/origin/g5/PASEO-LICENSE.txt origin/g5/PASEO-LICENSE.txt
node origin/g5/paseo.mjs "$OUT/validated.json" | tee "$OUT/reference.json"
sha256sum origin/g5/reference.mts "$OUT/validated.json" >> "$OUT/routing-sources.txt"
for route in A B C; do
  /usr/bin/time -f 'seconds=%e maxRSSKiB=%M exit=%x' -o "$OUT/$route.time" \
    timeout -k 5s 60s node origin/g5/observe.mjs "$route" "$OUT/validated.json" > "$OUT/$route.json"
done
