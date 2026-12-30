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

prefix(1, `import { selectCohort, admission, checkClaim, currentClaim, type Choice, type Stamp } from "./ak-consumer/adapter.mjs";
import { CurrentQuestion } from "./CohortContext.ts";
import { approved, assessAcceptance, assessBatchReplay, knownBatch } from "./ak-consumer/reports.mjs";`);
prefix(2200, `  const claimed = Context.Reference<Stamp[] | undefined>("ak/t3/cohort-claim", { defaultValue: () => undefined });`);
replace(2651, 2651, '      options: { readonly updateDelegatedCompletionOnly?: boolean; readonly claims?: readonly Stamp[] } = {},');
replace(19339, 19339, '      yield* writeSystemEvents(completionEvents, [], { updateDelegatedCompletionOnly: true, claims: [completionPlan.stamp] });');
prefix(2876, `    if (message?.delegatedCompletion && input.command.type === "notification.delivery.accept") {
      const proof = currentClaim(continuationRequests, projection.thread.id, "delivery");
      if (proof.mode === "kernel") {
        (yield* claimed)?.push(proof);
        const acceptance = assessAcceptance(input, message, parentRun, approved(continuationRequests, proof));
        if (acceptance !== "apply") throw new Error("Unavailable completion batch: " + acceptance);
      }
    }`);
prefix(20619, `    const replayOwner = command.type === "delegated_task.remote.complete"
      ? currentClaim(continuationRequests, command.parentThreadId, "delivery") : undefined;
    if (replayOwner?.mode === "kernel" && !approved(continuationRequests, replayOwner)) {
      const denied = assessBatchReplay(command, receipt, null, null, false);
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId, commandType: command.type, cause: "Completion replay: " + denied,
      });
    }`);
prefix(20648, `    if (replayOwner?.mode === "kernel" && command.type === "delegated_task.remote.complete") {
      const known = receipt.commandType === command.type ? knownBatch(storedEvents) : null;
      const current = known && (yield* projectionStore.getThreadRecords(
        command.parentThreadId, ["runs", "subagents"], {
          runIds: [known.owner.id as RunId], subagentIds: [known.task.id as NodeId],
        },
      ).pipe(Effect.mapError(cause => new OrchestratorProjectionError({
        threadId: command.parentThreadId, cause,
      }))));
      const replay = assessBatchReplay(command, receipt, known, current, approved(continuationRequests, replayOwner));
      if (replay !== "duplicate") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId, commandType: command.type, cause: "Completion replay: " + replay,
        });
      }
    }`);
prefix(20773, `    const activeQuestion = yield* CurrentQuestion;
    const claims: Stamp[] = activeQuestion && activeQuestion.command === command.commandId
      ? [activeQuestion.stamp] : [];`);
prefix(20774, "      Effect.provideService(claimed, claims),");
prefix(20842, "              claims,");
prefix(20931, "        claims,");
replace(12440, 12444, `      const admissionPlan = admission(continuationRequests, command, parentRun, parentNode);
      (yield* claimed)?.push(admissionPlan.proof);
      if (!admissionPlan.allowed || !parentNode || parentRun.rootNodeId === null) {`);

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
    const stamp = currentClaim(continuationRequests, input.parentProjection.thread.id, "delivery");
    (yield* claimed)?.push(stamp);
    const gate = selectCohort(continuationRequests, input, isLiveRun);
    const result = yield* projectCompletion(input, gate?.decision);
    gate?.observe(result);
    if (stamp.mode !== "shadow") checkClaim(continuationRequests, stamp);
    return { ...result, stamp };
  });`);
for (const name of ["adapter.mjs", "adapter.d.mts", "owner.mjs", "owner.d.mts", "reports.mjs", "reports.d.mts"]) {
  copyFileSync(new URL(name, import.meta.url), "ak-consumer/" + name, constants.COPYFILE_EXCL);
}
writeFileSync(file, patched.filter(line => line !== null).join("\n"));

const sink = "EventSink.ts";
const events = readFileSync(sink, "utf8");
assert.equal(createHash("sha256").update(events).digest("hex"),
  "0ba3115544d41fffc4d61cbc07d2445d6b54a3dea6ba51fbbccb8c0e63db6cc1");
const stages = events.split("\n");
function prepend(n, text) {
  stages[n - 1] = text + "\n" + stages[n - 1];
}
prepend(1, 'import { schema as cohortSchema, type Stamp } from "./ak-consumer/adapter.mjs";');
for (const n of [148, 252, 271]) prepend(n, "    readonly claims?: readonly Stamp[];");
prepend(381, `    yield* sql.unsafe(cohortSchema).pipe(Effect.orDie);
    const verifyCohortOwners = Effect.fnUntraced(function* (claims?: readonly Stamp[]) {
      for (const proof of claims ?? []) {
        const [current] = yield* sql\`SELECT generation, holder, mode FROM agentkernel_t3_owners
          WHERE thread=\${proof.thread} AND role=\${proof.role}\`;
        if (current ? current.generation !== proof.generation ||
            current.holder !== proof.holder || current.mode !== proof.mode : proof.generation !== 0) {
          return yield* Effect.die(new Error("Superseded cohort write"));
        }
      }
    });`);
for (const n of [971, 1407, 1541]) prepend(n, "          yield* verifyCohortOwners(input.claims);");
writeFileSync(sink, stages.join("\n"));
copyFileSync(new URL("CohortContext.ts", import.meta.url), "CohortContext.ts", constants.COPYFILE_EXCL);
const path = "DelegatedTaskQuestionReactor.ts";
const reactor = readFileSync(path, "utf8");
assert.equal(createHash("sha256").update(reactor).digest("hex"),
  "ce2aa1abe39d39017f595b2dc475271636a2bd5fb647b10db5a6bde89d50963a");
const revised = reactor.split("\n");
revised.splice(238, 9, `      const decision = question(continuations, task, request, parent.runs.some((run) => run.id === task.runId), event.payload.responseCapability.type);
      if (!decision.allowed) return;
      yield* wakeParent(task, request).pipe(Effect.provideService(CurrentQuestion, {
        command: "server:delegated-task-question:" + parentThreadId + ":" + request.id, stamp: decision.proof,
      }));`);
revised.splice(40, 0, "  const continuations = yield* ProviderContinuationRequests;");
revised.unshift('import { ProviderContinuationRequests } from "@t3tools/provider-core/server/ProviderContinuationRequests";',
  'import { CurrentQuestion } from "./CohortContext.ts";',
  'import { question } from "./ak-consumer/adapter.mjs";');
writeFileSync(path, revised.join("\n"));
