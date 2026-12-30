#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]
[[ $# -eq 2 && -d $1/agentkernel-scheduler && -d $2 ]]
here=$(cd "$(dirname "$0")" && pwd)
source=$(realpath "$1")
output=$(realpath "$2")
build=$(mktemp -d "${RUNNER_TEMP:?}/review-build.XXXXXXXX")
version=$(jq -er '.version' "$source/agentkernel-scheduler/package.json")
case "$version" in
  0.2.0-g1r.5) name=ak-review-0.2.0-g2a.1.tar.gz ;;
  0.2.0-g3.13|0.2.0-g3.14|0.2.0-g5.14|0.2.0-g5.15|0.2.0-g5.39) name=ak-review-$version.tar.gz ;;
  *) echo "Unregistered review build" >&2; exit 1 ;;
esac
cd "$build"
mkdir -p review/{node_modules,server/{review,receipts}}
cp "$here"/{paseo-plugin.json,index.server.ts} review/
cp "$here"/{channel,recover-admission}.mjs review/server/review/
cp "$here/../reports.mjs" review/server/
cp "$here/../receipts/bridge.mjs" review/server/receipts/
cp -R "$source/agentkernel-scheduler" review/node_modules/
cp "$here/../../../../LICENSE" review/
test -z "$(find review -type l -print -quit)"
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner --mode='u+rwX,go+rX,go-w' \
  -cf - review | gzip -n > "$output/$name"
cd "$output"
sha256sum "$name" > review.sha256
sha256sum -c review.sha256
