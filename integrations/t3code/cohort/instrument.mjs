import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const file = "Orchestrator.ts";
const fixture = "Orchestrator.control-reads.test.ts";
const test = readFileSync(fixture, "utf8");
assert.equal(createHash("sha256").update(test).digest("hex"),
  "e8d1d7f0ecfe7d5484d501d4ad75c614c9d342a4c20a65d7e059c695c33b9fb2");
const excerpt = (a, b) => test.split("\n").slice(a - 1, b).join("\n");
writeFileSync("Cohort.host.test.ts", `import { writeFileSync as saveObservation, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { attachController, install, currentClaim, transfer } from "./ak-consumer/owner.mjs";
import { switchCohort } from "./ak-consumer/adapter.mjs";
import { ProviderContinuationRequests } from "@t3tools/provider-core/server/ProviderContinuationRequests";
${excerpt(1, 98)}
it.effect("routes completion cohorts in one parent", () =>
${excerpt(2435, 2467)}
${readFileSync(new URL("exercise.inc", import.meta.url), "utf8")}`);

function edit(name, anchor, next) {
  const before = readFileSync(name, "utf8");
  assert.equal(before.split(anchor).length, 2, name + ": " + anchor);
  writeFileSync(name, before.replace(anchor, () => next));
}
function prefix(name, anchor, before) {
  edit(name, anchor, before + "\n" + anchor);
}

const dispatch = "        yield* dispatchRemoteDelegatedTaskComplete(command, events);";
edit(file, dispatch, dispatch + `
        if (globalThis.__akCohort?.sibling) {
          const taskId = globalThis.__akCohort.sibling;
          delete globalThis.__akCohort.sibling;
          yield* dispatchRemoteDelegatedTaskComplete({ ...command, taskId, result: "Done 1" }, events);
        }`);
prefix(file, "      const plan = yield* planDelegatedCompletionDelivery({\n" +
  (process.argv[2] === "native" ? "" : "        pending: pending.map(event => event.id), applied,\n") +
  "        parentProjection: projection ?? records,", `
      if (globalThis.__akCohort) globalThis.__akCohort.staged.push(pending.map(event => event.type));` +
  (process.argv[2] === "native" ? "" :
   '\n      if (globalThis.__akCohort?.mode === "incomplete" && applied.length) applied.pop();'));
prefix(file, "    const taskDelivery = input.updatedTask.completionDelivery;",
  '    if (globalThis.__akCohort) globalThis.__akCohort.planner.push(typeof decision === "undefined" ? "native" : "kernel");');
prefix(file, "    const messageId = yield* mapDelegatedCompletionError(",
  "    if (globalThis.__akCohort) globalThis.__akCohort.allocations++;");
prefix(file, "      yield* continuationRequests.offer({",
  "      if (globalThis.__akCohort) globalThis.__akCohort.offers++;");
if (process.argv[2] === "native") {
  prefix("ProviderContinuationService.ts", "        // The interrupted turn is already cancelled,",
    "        if (globalThis.__akCohort) globalThis.__akCohort.receives++;");
  prefix("ThreadManagementService.ts", "    const result = ensureCommandTranscripts(command).pipe(",
    '    if (globalThis.__akCohort && command.type === "message.dispatch") globalThis.__akCohort.effects.push(command.dispatchMode.type);');
}

const dual = "Cohort.dual.test.ts";
writeFileSync(dual, `import { writeFileSync as saveObservation } from "node:fs";
import { switchCohort } from "./ak-consumer/adapter.mjs";
import { attachController, install } from "./ak-consumer/owner.mjs";
import { ProviderContinuationRequests } from "@t3tools/provider-core/server/ProviderContinuationRequests";
${excerpt(1, 98)}
it.effect("commits one question and one independent launch", () => {
${excerpt(2292, 2292)}
${excerpt(2308, 2374)}
${readFileSync(new URL("dual.inc", import.meta.url), "utf8")}`);

edit(file, "  const idAllocator = yield* IdAllocator.IdAllocatorV2;", `
  const hostIds = yield* IdAllocator.IdAllocatorV2;
  const countedIds = (names, counter) => Object.fromEntries(Object.entries(names).map(([name, issue]) =>
    [name, (...args) => {
      const trial = globalThis.__akDual;
      if (trial) {
        const counts = trial.trace[counter];
        counts[name] = (counts[name] ?? 0) + 1;
        const lane = trial.trace.byRole[trial.role];
        const key = counter + "." + name;
        lane[key] = (lane[key] ?? 0) + 1;
      }
      return Reflect.apply(issue, names, args);
    }]));
  const idAllocator = {
    allocate: countedIds(hostIds.allocate, "allocations"),
    derive: countedIds(hostIds.derive, "derived"),
  };
`);
const message = "        cancelUnsettledEffects = yield* dispatchMessage(dispatched, events, effects);";
edit(file, message, message + `
        if (globalThis.__akDual && command.messageId.startsWith("message:delegated-task-question:")) {
          if (globalThis.__akDual.trace.mode === "discard") {
            yield* idAllocator.allocate.message({ threadId: command.threadId, ordinal: 1 });
          }
          globalThis.__akDual.role = "dispatch";
          try {
            yield* dispatchDelegatedTaskRequest(
              { ...globalThis.__akDual.command, commandId: command.commandId }, events, effects,
            );
          } finally {
            globalThis.__akDual.role = "delivery";
          }
        }`);
prefix(file, "    const committed = yield* eventSink\n      .commitCommand({", `
    if (command.type === "delegated_task.remote.complete") globalThis.__akCohort?.cut?.("paused");
    if (command.type === "message.dispatch" && globalThis.__akDual) globalThis.__akDual.withdraw();
`);
prefix("EventSink.ts", "          const reserved = yield* commandReceipts.insertIfAbsent({", `
          if (globalThis.__akDual) {
            globalThis.__akDual.trace.entry.push({
              roles: (input.claims ?? []).map(record => record.role),
              events: input.events.map(event => event.type),
              effects: input.effects.length,
            });
          }`);
if (process.argv[2] !== "native") {
  prefix(file, '      const denied = assessBatchReplay(command, receipt, null, null, false);',
    '      if (globalThis.__akCohort?.reports) globalThis.__akCohort.deniedFirst = true;');
  prefix(file, '      return yield* new OrchestratorDispatchError({\n        commandId: command.commandId, commandType: command.type, cause: "Completion replay: " + denied,',
    '      globalThis.__akCohort?.reports?.push(denied);');
  prefix(file, '      if (replay !== "duplicate") {', '      globalThis.__akCohort?.reports?.push(replay);');
  prefix(file, '        if (acceptance !== "apply") throw new Error("Unavailable completion batch: " + acceptance);',
    '        globalThis.__akCohort?.reports?.push(acceptance);');
  prefix(file, "    gate?.observe(result);", '    globalThis.__akCohort?.cut?.("race");');
  prefix(file, '    if (committed.receipt.status === "rejected") {',
    '    if (command.type === "delegated_task.remote.complete") globalThis.__akCohort?.cut?.("drain");');
  prefix("EventSink.ts", '          return yield* Effect.die(new Error("Superseded cohort write"));',
    '          if (globalThis.__akCohort) globalThis.__akCohort.denials = (globalThis.__akCohort.denials ?? 0) + 1;');
} else {
  edit("../persistence/Sqlite.ts", "export const layerMemory = NodeSqliteClient.layerMemory(layerSetup);",
    'export const layerMemory = Layer.provideMerge(layerSetup, NodeSqliteClient.layer({ filename: process.env.HOME + "/cohort.db" }));');
}
