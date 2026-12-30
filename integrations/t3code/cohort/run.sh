#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]
: "${HOST_SRC:?}" "${KERNEL_TGZ:?}" "${OUT:?}" "${RUNNER_TEMP:?}"
cohort_dir=$(cd "$(dirname "$0")" && pwd)
base="$cohort_dir/../preflight"
(
  cd "$HOST_SRC"
  sha256sum -c <<'DIGESTS'
67ecf6599e903959d963e0088f660eae83e639fb554b8f6f0493a324cc3cde5f  packages/provider-core/src/server/IdAllocator.ts
0ba3115544d41fffc4d61cbc07d2445d6b54a3dea6ba51fbbccb8c0e63db6cc1  apps/server/src/orchestration-v2/EventSink.ts
ce2aa1abe39d39017f595b2dc475271636a2bd5fb647b10db5a6bde89d50963a  apps/server/src/orchestration-v2/DelegatedTaskQuestionReactor.ts
f083bce22f1e371ace671dba78f5150dd956d640fe789beb589bedd98b16ed54  apps/server/src/persistence/Sqlite.ts
935d8f2af0c703f9c39517ee57cc4930b19d02d533be930b63f0e82f93614b43  LICENSE
9192dcd4e6d78c07cc35d80806cabea9789237dd385d1b58015c4637f2c43dd3  apps/server/src/orchestration-v2/runtimeLayer.ts
85cf85f064d8613dbff5d8f742ebdc44e096af7c50c9aa540b0680d57657797b  apps/server/testkit/ProviderReplayHarness.ts
f1af43bd01023cd2d6f551f097816e0aa0c3e5564ad9ff0b8ef0efcf0ab15b8f  apps/server/src/orchestration-v2/ProviderContinuationService.ts
c02dfd20241ca2352e5ad0eaef1d43d81bb999de1974d45dbf4237276341cd5f  apps/server/src/orchestration-v2/ThreadManagementService.ts
3155b232af1fec2e232e24f268d8a4970483da31833a716c16336ed3ff50f78d  apps/server/src/orchestration-v2/NotificationMailbox.ts
998dca9a68f27b22dddcfd2c9e66302047abbd6664bb63615af42d2832dfe9e8  packages/provider-core/src/server/ProviderContinuationRequests.ts
DIGESTS
  sha256sum "$cohort_dir"/*.{mjs,mts,ts,inc,sh} "$base"/{run.sh,instrument.mjs,observer.mjs} \
    "$base"/continuation/{instrument.mjs,judge.mjs} "$KERNEL_TGZ"
) | tee "$OUT/cohort-inputs.txt"
node "$cohort_dir/judge.mjs" | tee "$OUT/cohort-controls.json"
work=$(mktemp -d "$RUNNER_TEMP/t3-cohort.XXXXXXXX")
mkdir -p "$work/case" "$work/tmp"
cp "$base/instrument.mjs" "$work/"
cp "$base/observer.mjs" "$base/continuation/"{instrument.mjs,judge.mjs} "$work/case/"
cat "$base/run.sh" "$cohort_dir/trials.sh" > "$work/case/run.sh"
if ! COHORT_DIR="$cohort_dir" RUNNER_TEMP="$work/tmp" bash "$work/case/run.sh"; then
  for report in "$work/tmp"/t3.*/*.json; do
    [[ -s "$report" ]] || continue
    jq -r '.testResults[] | .message, (.assertionResults[] | select(.status == "failed") | .failureMessages[])' "$report" | head -c 6000
  done
  exit 1
fi
