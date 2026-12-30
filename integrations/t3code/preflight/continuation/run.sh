#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]
: "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
base=$(cd "$here/.." && pwd)
(
  cd "$HOST_SRC"
  sha256sum -c <<'DIGESTS'
9192dcd4e6d78c07cc35d80806cabea9789237dd385d1b58015c4637f2c43dd3  apps/server/src/orchestration-v2/runtimeLayer.ts
85cf85f064d8613dbff5d8f742ebdc44e096af7c50c9aa540b0680d57657797b  apps/server/testkit/ProviderReplayHarness.ts
f1af43bd01023cd2d6f551f097816e0aa0c3e5564ad9ff0b8ef0efcf0ab15b8f  apps/server/src/orchestration-v2/ProviderContinuationService.ts
c02dfd20241ca2352e5ad0eaef1d43d81bb999de1974d45dbf4237276341cd5f  apps/server/src/orchestration-v2/ThreadManagementService.ts
998dca9a68f27b22dddcfd2c9e66302047abbd6664bb63615af42d2832dfe9e8  packages/provider-core/src/server/ProviderContinuationRequests.ts
DIGESTS
  sha256sum "$here"/{run.sh,instrument.mjs,judge.mjs} "$base"/{run.sh,instrument.mjs,observer.mjs}
) | tee "$OUT/receiver-inputs.txt"

# Keep the producer's pinned install, unmodified stock test, observer and trial order.
work=$(mktemp -d "$RUNNER_TEMP/continuation.XXXXXXXX")
mkdir -p "$work/case" "$work/tmp"
cp "$base/instrument.mjs" "$work/"
cp "$base/"{run.sh,observer.mjs} "$here/"{instrument.mjs,judge.mjs} "$work/case/"
if ! RUNNER_TEMP="$work/tmp" bash "$work/case/run.sh"; then
  for report in "$work/tmp"/t3.*/{stock,native,shadow}.json; do
    [[ -s $report ]] || continue
    jq -r '.testResults[] | .message, (.assertionResults[] | select(.status == "failed") | .failureMessages[])' "$report" | head -c 6000
  done
  exit 1
fi
sha256sum "$work/tmp"/t3.*/host/apps/server/src/orchestration-v2/{ProviderContinuationService,ThreadManagementService}.ts >> "$OUT/receiver-inputs.txt"
