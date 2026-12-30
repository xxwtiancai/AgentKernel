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
import { attachController, install, currentClaim } from "./ak-consumer/owner.mjs";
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

const message = "        cancelUnsettledEffects = yield* dispatchMessage(dispatched, events, effects);";
edit(file, message, message + `
        if (globalThis.__akDual && command.messageId.startsWith("message:delegated-task-question:")) {
          yield* dispatchDelegatedTaskRequest(
            { ...globalThis.__akDual.command, commandId: command.commandId }, events, effects,
          );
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
  prefix(file, "    gate?.observe(result);", '    globalThis.__akCohort?.cut?.("race");');
  prefix(file, '    if (committed.receipt.status === "rejected") {',
    '    if (command.type === "delegated_task.remote.complete") globalThis.__akCohort?.cut?.("drain");');
  prefix("EventSink.ts", '          return yield* Effect.die(new Error("Superseded cohort write"));',
    '          if (globalThis.__akCohort) globalThis.__akCohort.denials = (globalThis.__akCohort.denials ?? 0) + 1;');
} else {
  edit("../persistence/Sqlite.ts", "export const layerMemory = NodeSqliteClient.layerMemory(layerSetup);",
    'export const layerMemory = Layer.provideMerge(layerSetup, NodeSqliteClient.layer({ filename: process.env.HOME + "/cohort.db" }));');
}
