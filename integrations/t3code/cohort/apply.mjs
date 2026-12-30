import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants, copyFileSync, readFileSync, realpathSync, writeFileSync } from "node:fs";

assert.ok(realpathSync(".").endsWith("/apps/server/src/orchestration-v2"));
const file = "Orchestrator.ts";
const source = readFileSync(file, "utf8");
assert.equal(createHash("sha256").update(source).digest("hex"),
  "0449b8512d9ab576b0cc63ee1d8525d39edf75c9b2fa8f0b4cb6891854719114");
const lines = source.split("\n");
const original = (start, end) => lines.slice(start - 1, end).join("\n");
const patched = [...lines];
const prefix = (line, value) => { patched[line - 1] = value + "\n" + patched[line - 1]; };
const replace = (start, end, value) => {
  patched[start - 1] = value;
  for (let i = start; i < end; i++) patched[i] = null;
};

prefix(1, 'import { selectCohort, type Choice } from "./ak-consumer/adapter.mjs";');
for (const line of [4931, 13667]) {
  prefix(line, '        pending: (yield* Ref.get(events)).map(event => event.id), applied: [],');
}
prefix(5139, '      const applied: string[] = [];');
replace(5142, 5142, `          : pending.reduce<OrchestrationV2ThreadProjection>((state, event) => {
              const next = applyToProjection(state, event);
              applied.push(event.id);
              return next;
            }, {`);
prefix(5148, "        pending: pending.map(event => event.id), applied,");
prefix(19243, "        pending: [], applied: [],");

replace(18675, 18686, `  type CompletionInput = {
${original(18678, 18685)}
    readonly pending: readonly string[];
    readonly applied: readonly string[];
  };
  const projectCompletion = Effect.fnUntraced(function* (input: CompletionInput, decision: Choice | undefined) {`);
replace(18688, 18692, `    if (decision ? decision.kind === "suppress" && decision.state === "unchanged" : (
${original(18689, 18691)}
    )) {`);
replace(18701, 18706, `    if (decision ? decision.kind === "suppress" && decision.state === "disposed" : (
${original(18702, 18705)}
    )) {`);
prefix(18720, '    if (input.parentRun === undefined) throw new Error("Missing completion parent");');
replace(18721, 18721, "    if (!decision &&");
replace(18734, 18734, "    const deliveryRun = decision ? undefined : completionDeliveryRun(input.parentProjection, delivery);");
replace(18736, 18736, `      if (decision ? decision.kind === "merge" && !decision.offer :
          deliveryRun?.status === "queued" && deliveryRun.userMessageId === delivery.messageId) {`);
for (const line of [18737, 18794]) {
  const indent = line === 18737 ? "        " : "      ";
  replace(line, line, indent + 'const taskIds = decision?.kind === "merge" ? [...decision.tasks] as NodeId[] :\n' +
    indent + "  Array.from(new Set([...delivery.taskIds, input.task.id]));");
}
replace(18779, 18779, '      if (decision ? decision.kind === "delay" : deliveryRun !== undefined) {');
replace(18819, 18819, '    const generation = decision?.kind === "reserve" ? decision.generation : cohort?.nextGeneration ?? 1;');
prefix(18855, `
${original(18675, 18676)}
  )(function* (input: CompletionInput) {
    const gate = selectCohort(continuationRequests, input, isLiveRun);
    const result = yield* projectCompletion(input, gate?.decision);
    gate?.observe(result);
    return result;
  });`);
for (const name of ["adapter.mjs", "adapter.d.mts"]) {
  copyFileSync(new URL(name, import.meta.url), "ak-consumer/" + name, constants.COPYFILE_EXCL);
}
writeFileSync(file, patched.filter(line => line !== null).join("\n"));
