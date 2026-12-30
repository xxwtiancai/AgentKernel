import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDomain, decide, resolveTransition } from "agentkernel-scheduler/v2";
import { OrcaTasks } from "../orca.mjs";
import { cases, judge } from "./cases.mjs";

function localRoute(states, current, ending, counts) {
  const step = states[current];
  let target;
  if (Object.hasOwn(ending, "outcome")) {
    target = step.on[Object.hasOwn(step.on, ending.outcome) ? ending.outcome : "*"];
    if (!target) return { kind: "unhandled", reason: 'unhandled outcome "' + ending.outcome + '" on step "' + current + '"' };
  } else {
    const fields = {
      error: ["onError", "failed and has no on_error route"],
      skipped: ["onSkipped", "was skipped and has no on_skipped route"],
      timed_out: ["onTimeout", "timed out and has no on_timeout route"],
      max_loops_exceeded: ["onMaxLoopsExceeded", "reached its loop limit and has no on_max_loops_exceeded route"],
    };
    const [field, reason] = fields[ending.engineResult];
    target = step[field];
    if (!target) return { kind: "unhandled", reason: 'step "' + current + '" ' + reason };
  }
  const spent = new Set();
  while (target.next) {
    const destination = states[target.next];
    if (destination.maxLoops === undefined || (counts[target.next] ?? 0) < destination.maxLoops) {
      return { kind: "next", stateId: target.next };
    }
    if (spent.has(target.next)) throw new Error("Invalid loop chain in A");
    spent.add(target.next);
    target = destination.onMaxLoopsExceeded;
  }
  return { kind: "terminal", target };
}

function orca() {
  const store = new OrcaTasks();
  const work = store.createTask("continue", "sample");
  for (const id of ["ending", "paused"]) store.createGate(id, work.id);
  return (id, body) => {
    const status = store.resolveGate(id, body);
    const started = work.status === "ready";
    if (started) work.status = "dispatched";
    return { status, starts: Number(started), answer: store.gates.get("ending").resolution };
  };
}

function existing() {
  let domain = createDomain("sample");
  let sequence = 0;
  const targets = { worker: { state: "idle", instance: "worker",
    caps: { routes: [], lookup: false, dedup: false, cancel: true } } };
  function apply(actor, fact) {
    const command = { schema: 2, scope: "sample", id: String(++sequence), actor, fact };
    const result = decide(domain, command, { authorized: true, mode: "L2", generation: 1, policy: "example",
      namespace: "origin", capacity: 1, nowMs: sequence, principal: actor, instance: actor, targets });
    domain = result.next;
    return result;
  }
  apply("lead", { kind: "submit", task: "continue", lane: "sample", to: "worker", input: "", after: [] });
  for (const id of ["ending", "paused"]) {
    apply("lead", { kind: "gate", id, task: "continue", epoch: 0, to: "lead" });
  }
  return (id, body) => {
    const result = apply("lead", { kind: "resolve", id, body });
    const starts = apply("@host", { kind: "tick" }).actions;
    for (const action of starts) {
      assert.equal(action.intent.kind, "start");
      assert.equal(action.intent.task, "continue");
    }
    return { status: result.outcome, starts: starts.length, answer: domain.gates.find(g => g.id === "ending").answer };
  };
}

const route = process.argv[2];
assert.ok(["A", "B", "C"].includes(route));
const { states } = JSON.parse(readFileSync(process.argv[3], "utf8"));
const start = performance.now();
const observations = cases.map(([state, ending, counts]) => {
  const resolve = route === "A" ? localRoute : resolveTransition;
  const release = route === "C" ? existing() : orca();
  const first = JSON.stringify(ending);
  const statuses = [], dispatches = [];
  let transition;
  for (const [id, body] of [["ending", first], ["ending", first], ["ending", '{"outcome":"different"}'],
    ["paused", "resume"], ["paused", "resume"]]) {
    const { status, answer, starts } = release(id, body);
    statuses.push(status);
    dispatches.push(starts);
    if (starts) transition = resolve(states, state, JSON.parse(answer), counts);
  }
  return { state, ending, counts, statuses, dispatches, transition };
});
judge(observations);
console.log(JSON.stringify({ route, observations, elapsedMs: performance.now() - start, usage: process.resourceUsage() }));
