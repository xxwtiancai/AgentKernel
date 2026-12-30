import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const file = "Orchestrator.ts";
const fixture = "Orchestrator.control-reads.test.ts";
const test = readFileSync(fixture, "utf8");
assert.equal(createHash("sha256").update(test).digest("hex"),
  "e8d1d7f0ecfe7d5484d501d4ad75c614c9d342a4c20a65d7e059c695c33b9fb2");
const excerpt = (a, b) => test.split("\n").slice(a - 1, b).join("\n");
writeFileSync("Cohort.host.test.ts", `import { writeFileSync as saveObservation } from "node:fs";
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
