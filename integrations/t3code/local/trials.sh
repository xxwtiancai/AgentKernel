# Continue in the disposable G6a consumer, using the same pinned host, process and test launcher.
original="$HOST_SRC/apps/server/src/orchestration-v2"
cp "$original"/{Orchestrator,Orchestrator.control-reads.test,ProviderContinuationService,ThreadManagementService}.ts "$src/"
(
  cd "$src"
  node "$LOCAL_DIR/apply.mjs"
  cp "$LOCAL_DIR/route.test.mjs" ak-consumer/
  node --test ak-consumer/route.test.mjs | tee "$OUT/local-route.tap"
  diff -u --label a/apps/server/src/orchestration-v2/ProviderContinuationService.ts \
    --label b/apps/server/src/orchestration-v2/ProviderContinuationService.ts \
    "$original/ProviderContinuationService.ts" ProviderContinuationService.ts > "$OUT/local.patch" || [[ $? == 1 ]]
  test -s "$OUT/local.patch"
  sha256sum ProviderContinuationService.ts ak-consumer/route.{mjs,d.mts} >> "$OUT/local-inputs.txt"
  node "$here/instrument.mjs" native
  node "$LOCAL_DIR/instrument.mjs"
  sha256sum ProviderContinuationService.ts ThreadManagementService.ts "$testfile" >> "$OUT/local-inputs.txt"
)
for mode in off shadow managed disabled race drain; do
  check_host "local-$mode"
done
node "$LOCAL_DIR/judge.mjs" "$OUT" | tee "$OUT/local-verdict.json"
