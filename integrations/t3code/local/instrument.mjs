import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const test = "Orchestrator.control-reads.test.ts";
const receiver = "ProviderContinuationService.ts";

function edit(file, needle, replacement) {
  const initial = readFileSync(file, "utf8");
  assert.equal(initial.split(needle).length, 2, file + ": " + needle);
  writeFileSync(file, initial.replace(needle, () => replacement));
}
function before(file, needle, extra) {
  edit(file, needle, extra + needle);
}

before(receiver, "  const sourceRun = projection.runs.find((candidate) => candidate.id === completion.parentRunId);",
  "  if (globalThis.__akT3?.local) globalThis.__akT3.local.native++;\n");
before(receiver, "          const delivery = ticket.delivery;",
  "          globalThis.__akT3?.decision?.(ticket);\n");
before(receiver, "          const commandId = yield* ids.allocate.command({",
  "          if (globalThis.__akT3?.local) globalThis.__akT3.local.commands++;\n");
before(test, 'import * as NodeSqlite from "node:sqlite";',
  'import { switchCompletion } from "./ak-consumer/route.mjs";\n');

before(test, "    globalThis.__akT3 = trace;", `
    const mode = process.env.AK_TRACE.split("/").at(-1).slice("t3-local-".length, -5);
    const local = trace.local = { mode, native: 0, commands: 0, ended: false, decisions: [] };
    let epoch = 0;
    const change = next => { epoch = switchCompletion(requests, parentThreadId, epoch, next); };
    if (mode !== "off") change(mode === "shadow" ? "shadow" : "managed");
    if (mode === "disabled") change("native");
    trace.decision = ticket => {
      local.decisions.push({
        mode: ticket.mode, epoch: ticket.epoch, dispatch: !!ticket.delivery,
        ...(ticket.mode === "shadow" && { agrees: ticket.agrees }),
      });
      if (mode === "race" && local.decisions.length === 1) {
        change("native");
        assert.equal(ticket.current(), false);
      }
    };
    trace.send = command => {
      dispatched.push(command);
      if (mode === "drain" && dispatched.length === 1) change("native");
    };
    const waitForSettled = Effect.gen(function* () {
      for (let i = 0; i < 5; i++) {
        const pending = requests.settled(parentThreadId);
        if (pending === undefined) return;
        yield* pending;
      }
      assert.fail("Continuation queue did not settle");
    });
`);
edit(test, `    const pending = requests.settled(parentThreadId);
    if (pending !== undefined) yield* pending;
    trace.settled = requests.settled(parentThreadId) === undefined;`, `
    yield* waitForSettled;
    assert.equal(dispatched.length, 1);
    assert.ok(received[0]?.delegatedCompletion);
    const originalWake = received[0];
    const oldBatch = { ...originalWake.delegatedCompletion, generation: originalWake.delegatedCompletion.generation - 1 };
    for (const repeat of [{ ...originalWake, delegatedCompletion: oldBatch }, originalWake]) {
      yield* requests.offer(repeat);
      yield* waitForSettled;
      assert.equal(dispatched.length, 1);
    }
    trace.settled = requests.settled(parentThreadId) === undefined;
    local.ended = trace.settled && epoch === local.decisions.at(-1)?.epoch;
`);
