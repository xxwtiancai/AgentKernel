original="$HOST_SRC/apps/server/src/orchestration-v2"
cp "$original"/{Orchestrator,Orchestrator.control-reads.test,ProviderContinuationService,ThreadManagementService}.ts "$src/"
(
  cd "$src"
  node "$COHORT_DIR/apply.mjs"
  cp "$COHORT_DIR"/{adapter.test,revoke}.mjs ak-consumer/
  node --test ak-consumer/adapter.test.mjs | tee "$OUT/cohort-adapter.tap"
  mkdir "$work/patched"
  for file in Orchestrator.ts EventSink.ts DelegatedTaskQuestionReactor.ts; do
    diff -u --label "a/apps/server/src/orchestration-v2/$file" --label "b/apps/server/src/orchestration-v2/$file" \
      "$original/$file" "$file" >> "$OUT/cohort.patch" || [[ $? == 1 ]]
    sha256sum "$file" >> "$OUT/cohort-inputs.txt"
    mv "$file" "$work/patched/"
    cp "$original/$file" .
  done
  test -s "$OUT/cohort.patch"
  sha256sum CohortContext.ts ak-consumer/adapter.{mjs,d.mts} ak-consumer/owner.{mjs,d.mts} ak-consumer/reports.{mjs,d.mts} >> "$OUT/cohort-inputs.txt"
  node "$COHORT_DIR/instrument.mjs" native
  sha256sum Orchestrator.ts EventSink.ts Cohort.*test.ts ProviderContinuationService.ts ThreadManagementService.ts \
    ../persistence/Sqlite.ts >> "$OUT/cohort-inputs.txt"
)
testfile=Cohort.host.test.ts
case_name="routes completion cohorts in one parent"
check_host cohort-native
testfile=Cohort.dual.test.ts
case_name="commits one question and one independent launch"
check_host dual-native
(
  cd "$src"
  cp "$work/patched/"*.ts .
  node "$COHORT_DIR/instrument.mjs" switched
  sha256sum Orchestrator.ts EventSink.ts Cohort.*test.ts DelegatedTaskQuestionReactor.ts >> "$OUT/cohort-inputs.txt"
)
testfile=Cohort.host.test.ts
case_name="routes completion cohorts in one parent"
for mode in shadow kernel disabled incomplete reports race drain paused-1 paused-2 paused-3; do
  check_host "cohort-$mode"
done
testfile=Cohort.dual.test.ts
case_name="commits one question and one independent launch"
for mode in shadow delivery dispatch both withdraw discard; do
  check_host "dual-$mode"
done
node "$COHORT_DIR/judge.mjs" "$OUT" | tee "$OUT/cohort-verdict.json"
