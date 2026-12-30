import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { validateWorkflowIR, WorkflowValidationError } from "@getpaseo/workflows";
import { resolveTransition as reference } from "./reference.mts";
import { resolveTransition } from "agentkernel-scheduler/v2";
import { cases } from "./cases.mjs";

const definition = JSON.parse(readFileSync(new URL("definition.json", import.meta.url), "utf8"));
for (const corrupt of [
  draft => { draft.on = []; },
  draft => { draft.states.review.on.reject.next = "missing"; },
  draft => { delete draft.states.repair.onMaxLoopsExceeded; },
  draft => { delete draft.states.repair.maxLoops; },
  draft => { draft.states.review.on.reject.terminal = "done"; },
]) {
  const draft = structuredClone(definition);
  corrupt(draft);
  assert.throws(() => validateWorkflowIR(draft), WorkflowValidationError);
}
const workflow = validateWorkflowIR(definition);
assert.deepEqual(workflow, definition);
const outputs = [];
for (const [state, ending, visits, expected] of cases) {
  const source = reference(workflow.states, state, ending, visits);
  const packaged = resolveTransition(workflow.states, state, ending, visits);
  assert.deepEqual(source, expected);
  assert.deepEqual(packaged, expected);
  outputs.push({ state, ending, visits, source, packaged });
}
writeFileSync(process.argv[2], JSON.stringify(workflow) + "\n", { flag: "wx" });
console.log(JSON.stringify({ controls: 5, cases: outputs }));
