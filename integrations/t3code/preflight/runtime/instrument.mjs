import { readFileSync, writeFileSync } from "node:fs";

function replace(file, needle, replacement) {
  const input = readFileSync(file, "utf8");
  const parts = input.split(needle);
  if (parts.length !== 2) throw new Error("Expected one pinned insertion point in " + file + " for " + needle);
  writeFileSync(file, parts[0] + replacement + parts[1]);
}

const test = "runtimeLayer.test.ts";
const anchor = 'import * as EffectWorker from "./EffectWorker.ts";';
if (process.argv[2] === "shadow") {
  replace(test, anchor, 'import { observe } from "./ak-consumer/observer.mjs";\n' + anchor);
  replace(test, "globalThis.__akRuntime = trace;", `
        trace.observe = observe;
        globalThis.__akRuntime = trace;`);
} else {
  replace(test, anchor, `import { writeFileSync as saveTrace } from "node:fs";
import { execFileSync as readFiles } from "node:child_process";
${anchor}`);
  const db = "Layer.provide(SqlitePersistence.layerMemory),\n  Layer.provide(layerCheckpointStoreTest),\n  // Exposed so tests";
  replace(test, db, db.replace("Layer.provide(", "Layer.provideMerge("));
  const entry = '        yield* orchestrator.dispatch({\n          type: "queued-run.edit",';
  replace(test, entry, `
        const sql = yield* SqlClient.SqlClient;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const snapshot = sql\`SELECT total_changes() AS writes,
          (SELECT count(*) FROM orchestration_v2_projection_messages) AS messages,
          (SELECT count(*) FROM orchestration_v2_projection_runs) AS runs,
          (SELECT count(*) FROM orchestration_v2_effect_outbox) AS outbox,
          (SELECT coalesce(sum(attempt_count),0) FROM orchestration_v2_effect_outbox) AS attempts\`;
        const files = () => JSON.parse(readFiles(process.execPath, [
          "--input-type=module", "-e",
          'import { existsSync, readFileSync } from "node:fs"; console.log(JSON.stringify(process.argv.slice(1).map(p => existsSync(p) ? readFileSync(p, "utf8") : null)))',
          filePath(shared), filePath(dropped)
        ], { encoding: "utf8", timeout: 5000 }));
        const status = Effect.gen(function* () {
          const rows = yield* outbox.listByCommandId(CommandId.make(key + ":edit"));
          assert.lengthOf(rows, 1);
          return [rows[0].status, rows[0].attemptCount];
        });
        const trace = {
          before: (yield* snapshot)[0], files: [files()], statuses: [], claims: [], calls: [],
          allocations: 0, advice: [], removals: [],
          label(id) { return id === shared.id ? "shared" : id === dropped.id ? "dropped" : "unknown"; }
        };
        globalThis.__akRuntime = trace;
${entry}`);
  const drain = '        yield* worker.drain();\n\n        assert.isFalse(yield* fileSystem.exists(filePath(dropped)));';
  replace(test, drain, `        trace.statuses.push(yield* status);
        trace.drained = yield* worker.drain();
        trace.again = yield* worker.drain();
        trace.statuses.push(yield* status);
        trace.after = (yield* snapshot)[0];
        trace.files.push(files());
        delete globalThis.__akRuntime;
        saveTrace(process.env.AK_TRACE, JSON.stringify(trace) + "\\n", { flag: "wx" });

        assert.isFalse(yield* fileSystem.exists(filePath(dropped)));`);
  const worker = "EffectWorker.ts";
  const claim = "          const effect = claimed.value;";
  replace(worker, claim, claim + "\n          globalThis.__akRuntime?.claims.push(effect.request.type);");
  const execute = '      execute: Effect.fn("OrchestrationEffectExecutorV2.execute")(function (effect, options) {';
  replace(worker, execute, execute + "\n        globalThis.__akRuntime?.calls.push(effect.request.type);");
  const cleanup = "              yield* resourceCleanup.cleanupAttachments(";
  replace(worker, cleanup, `              const trace = globalThis.__akRuntime;
              if (trace) {
                trace.request = request.attachmentIds.map(trace.label);
                trace.referenced = request.attachmentIds.map(id => referenced.has(id));
                if (trace.observe) {
                  trace.advice = trace.observe(Object.freeze(request.attachmentIds.map(task =>
                    Object.freeze({ task, referenced: referenced.has(task) }))));
                }
              }
${cleanup}`);
  const remove = "  return Effect.forEach(\n    attachmentStoragePaths(path),";
  replace("../attachmentStore.ts", remove, `  const trace = globalThis.__akRuntime;
  if (trace) trace.removals.push(trace.label(NodePath.basename(path, ".png")));
${remove}`);
  replace("../../../../packages/provider-core/src/server/IdAllocator.ts",
    "      event: () => allocateEventId,",
    "      event: () => { if (globalThis.__akRuntime) globalThis.__akRuntime.allocations++; return allocateEventId; },");
}
