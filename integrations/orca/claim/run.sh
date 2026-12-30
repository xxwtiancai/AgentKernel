#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${RUNNER_TEMP:?}" "${HOST_SRC:?}" "${OUT:?}" "${KERNEL_TGZ:?}"
here=$(cd "$(dirname "$0")" && pwd)
pin=8a238481be32889e88b0c8c1abe4bb4049069fea
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$pin" ]]
work=$(mktemp -d "$RUNNER_TEMP/orca-claim.XXXXXXXX")
host="$work/host"
mkdir -p "$host" "$work/data" "$OUT"
git -C "$HOST_SRC" archive "$pin" | tar xf - -C "$host"
cd "$host"
db=src/main/runtime/orchestration/db
{
  echo "$pin"
  node --version
  npm --version
  sha256sum "$KERNEL_TGZ" "$here"/*.{mjs,ts,patch,sh} "$here"/../local/mailbox.{ts,patch}
  sha256sum -c <<HASHES
ff1b611f80580d49f4b97e93a97b24eb050b0671b26b8afe16341fab699112f3  LICENSE
6c67342f23c196d91f323f1a7b93d413942edc3bbe226fab6a83d66db10ca3c2  pnpm-lock.yaml
1ea7a99302c012fe70cef29a3a0d08698d36e596c281d0925e02047e2e0aafef  $db/tasks/task-start-claim.ts
c10381685a0e09c4fcbcd8d1ee57873b2a4c992a405d49193328837f939d6f00  $db/worker-dispatch/worker-dispatch-start.ts
54b8607c06d732f0be83a7787cb7c2c6aea78872c2360b25a13d5f1c1a0a95b6  $db/worker-dispatch/worker-dispatch-authority.ts
224e4d0a5b43841c645d54ca6d3f0aee4e0fadea7c777fea0ece46223c7f369b  $db/remote-owned/remote-placements.ts
2e607e6b7560d25bc21cda8d0bce050895783de3bd5305d0c6a1e633af7abd9c  $db/dispatch-context/worker-report-settlement.ts
e32063cc6993c6554382f43092d77f8715985d79341fcccfdf87858e604046f6  $db/../workers/lifecycle/lifecycle-reconciliation.ts
655e80b5a86b20dcf0bdbcb2d1d0db690065a51583867a0ebb3c0292ac50bd2a  $db/messages/role-mailbox-delivery.ts
HASHES
} | tee "$OUT/sources.txt"
git apply --check "$here/reference.patch"
git apply --check "$here/claim.patch" "$here/report.patch" "$here/../local/mailbox.patch"
node "$here/grade.mjs" | tee "$OUT/controls.json"
cd "$work"
fetch() {
  curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location \
    --max-time 100 --retry 3 --retry-all-errors "$1" --output "$2"
}
locked() {
  local name=$1 version=$2 folder=$3 hash
  local archive="${name##*/}-$version.tgz"
  hash=$(awk -v pkg="$name@$version" '
    $0 == "  " pkg ":" || $0 == "  \047" pkg "\047:" {
      getline
      if ($0 ~ /integrity: sha512-/) {
        sub(/^.*sha512-/, "")
        sub(/}.*/, "")
        print
        exit
      }
    }' "$host/pnpm-lock.yaml")
  [[ -n $hash ]]
  fetch "https://registry.npmjs.org/$name/-/$archive" "$archive"
  [[ $(openssl dgst -sha512 -binary "$archive" | openssl base64 -A) == "$hash" ]]
  mkdir -p "$folder"
  tar -xzf "$archive" --strip-components=1 -C "$folder"
}
locked zod 4.6.7 node_modules/zod
locked @esbuild/linux-x64 0.28.2 esbuild
mkdir -p node_modules/@orca
ln -s "$host/src/packages/process-host" node_modules/@orca/process-host
cp "$here"/{trace,report-trace}.mjs .
cat > "$host/$db/claim-entry.ts" <<'TS'
export { OrchestrationDb } from "./orchestration-db"
export { reserveRemotePlacement } from "./remote-owned/remote-placements"
export { openRemoteRunLink } from "./remote-owned/remote-run-links"
export { getRemotePlacement, markRemotePlacementNeverSent } from "./remote-owned/remote-placement-hold"
export { reconcileLifecycleMessage } from "../workers/lifecycle/lifecycle-reconciliation"
TS
bundle() {
  NODE_PATH="$work/node_modules" esbuild/bin/esbuild "$host/$db/claim-entry.ts" \
    --bundle --conditions=orca-source --platform=node --format=cjs --target=node24 \
    --outfile="$1.cjs" --metafile="$OUT/$1-build.json"
  sha256sum "$1.cjs" >> "$OUT/sources.txt"
}
measure() {
  local mode=$1
  mkdir "$work/home-$mode"
  sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$(id -u)" --regid="$(id -g)" \
    --clear-groups --no-new-privs /usr/bin/env -i "PATH=$PATH" "HOME=$work/home-$mode" "OUT=$OUT" CI=true \
    /usr/bin/time -o "$OUT/$mode.time" -f 'seconds=%e maxRSSKiB=%M status=%x' \
    timeout -k 5s 300s node trace.mjs "$mode"
  if [[ $mode == claim || $mode == both ]]; then
    for index in 0 1 2; do
      cp "data/$mode-$index.db.effects" "$OUT/$mode.json.$index.effects"
    done
  fi
  node "$here/grade.mjs" "$mode" "$OUT/$mode.json" "${2:-}" | tee "$OUT/$mode-verdict.json"
  (cd "$OUT" && sha256sum "$mode.json" > "$mode.sha256")
}
reports() {
  local mode=$1
  mkdir "$work/home-reports-$mode"
  sudo -n /usr/bin/unshare --net /usr/bin/setpriv --reuid="$(id -u)" --regid="$(id -g)" \
    --clear-groups --no-new-privs /usr/bin/env -i "PATH=$PATH" "HOME=$work/home-reports-$mode" "OUT=$OUT" CI=true \
    /usr/bin/time -o "$OUT/reports-$mode.time" -f 'seconds=%e maxRSSKiB=%M status=%x' \
    timeout -k 5s 300s node report-trace.mjs "$mode"
  node "$here/report-grade.mjs" "$mode" "$OUT/reports-$mode.json" | tee "$OUT/reports-$mode-verdict.json"
  (cd "$OUT" && sha256sum "reports-$mode.json" > "reports-$mode.sha256")
}
bundle native
measure native
reports native
sha256sum data/seed.db >> "$OUT/sources.txt"
git -C "$host" apply "$here/reference.patch"
bundle reference
measure reference "$OUT/native.json"
git -C "$host" apply -R "$here/reference.patch"
cmp "$host/$db/tasks/task-start-claim.ts" "$HOST_SRC/$db/tasks/task-start-claim.ts"
printf '%s\n' '{"private":true,"type":"module"}' > package.json
mkdir consumer
cp package.json consumer/
(cd consumer && npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$KERNEL_TGZ")
ln -s "$work/consumer/node_modules/agentkernel-scheduler" node_modules/agentkernel-scheduler
git -C "$host" apply "$here/claim.patch" "$here/report.patch" "$here/../local/mailbox.patch"
cp "$here/claim.ts" "$host/$db/tasks/agentkernel-claim.ts"
cp "$here/report.ts" "$host/$db/dispatch-context/agentkernel-report.ts"
cp "$here/../local/mailbox.ts" "$host/$db/messages/agentkernel-mail.ts"
cat >> "$host/$db/claim-entry.ts" <<'TS'
export { changeClaimPolicy } from "./tasks/agentkernel-claim"
export { registerReports, captureReport } from "./dispatch-context/agentkernel-report"
export { changeMailPolicy } from "./messages/agentkernel-mail"
TS
bundle candidate
for mode in off shadow claim mail both; do
  measure "$mode" "$OUT/native.json"
done
reports managed
git -C "$host" apply -R "$here/claim.patch" "$here/report.patch" "$here/../local/mailbox.patch"
for f in tasks/task-start-claim worker-dispatch/worker-dispatch-{start,authority} remote-owned/remote-placements messages/role-mailbox-delivery dispatch-context/worker-report-settlement; do
  cmp "$host/$db/$f.ts" "$HOST_SRC/$db/$f.ts"
done
