original="$HOST_SRC/apps/server/src/orchestration-v2"
cp "$original"/{Orchestrator,Orchestrator.control-reads.test,ProviderContinuationService,ThreadManagementService}.ts "$src/"
(
  cd "$src"
  node "$COHORT_DIR/apply.mjs"
  cp "$COHORT_DIR/adapter.test.mjs" ak-consumer/
  node --test ak-consumer/adapter.test.mjs | tee "$OUT/cohort-adapter.tap"
  diff -u --label a/apps/server/src/orchestration-v2/Orchestrator.ts \
    --label b/apps/server/src/orchestration-v2/Orchestrator.ts \
    "$original/Orchestrator.ts" Orchestrator.ts > "$OUT/cohort.patch" || [[ $? == 1 ]]
  test -s "$OUT/cohort.patch"
  sha256sum Orchestrator.ts ak-consumer/adapter.{mjs,d.mts} >> "$OUT/cohort-inputs.txt"
  mv Orchestrator.ts "$work/planner.ts"
  cp "$original/Orchestrator.ts" .
  node "$COHORT_DIR/instrument.mjs" native
  sha256sum Orchestrator.ts Cohort.host.test.ts ProviderContinuationService.ts ThreadManagementService.ts >> "$OUT/cohort-inputs.txt"
)
testfile=Cohort.host.test.ts
case_name="routes completion cohorts in one parent"
check_host cohort-native
(
  cd "$src"
  cp "$work/planner.ts" Orchestrator.ts
  node "$COHORT_DIR/instrument.mjs" switched
  sha256sum Orchestrator.ts Cohort.host.test.ts >> "$OUT/cohort-inputs.txt"
)
for mode in shadow kernel disabled incomplete; do
  check_host "cohort-$mode"
done
node "$COHORT_DIR/judge.mjs" "$OUT" | tee "$OUT/cohort-verdict.json"
