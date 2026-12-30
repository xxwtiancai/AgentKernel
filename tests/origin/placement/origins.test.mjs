import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { selectEnvironment, trackRemote, reconcileRemote } from "agentkernel-scheduler/v2";
import { isRemoteAttemptSettledForRetry } from "../g4/orca.mts";
import { chooseLoadBalancedEnvironment } from "./t3.mts";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const scope = { scope: "site", principal: "owner", project: "review", provider: "editor" };
const now = 100_000;
const resources = {
  sampledAt: now, cpuUtilization: 0.2, cpuCount: 8, availableMemoryBytes: 8_000, totalMemoryBytes: 16_000,
};
const key = environmentId => ({ environmentId, instance: environmentId + "/1", pairGeneration: 1 });

test("TC12 and OR05 reference bodies match the reviewed source slices", () => {
  assert.equal(sha(read("./t3.mts").split("\n").slice(9, 52).join("\n")),
    "99f086643eeaf324d01569b693cbbb89b3d89f9e0d26385ae9bc8af23261b2f1");
  assert.equal(sha(read("../g4/orca.mts").split("\n").slice(30, 41).join("\n")),
    "93952b894ed0345c20a7d586d7eb15992a95fa4c24f65e55429c9a5f723bfaa1");
  assert.equal(sha(read("../g4/T3-LICENSE.txt")), "935d8f2af0c703f9c39517ee57cc4930b19d02d533be930b63f0e82f93614b43");
  assert.equal(sha(read("../ORCA-LICENSE.txt")), "ff1b611f80580d49f4b97e93a97b24eb050b0671b26b8afe16341fab699112f3");
});

function compare(inputs, expected = chooseLoadBalancedEnvironment(inputs, now)) {
  const candidates = inputs.map(item => ({
    ...key(item.environmentId), ...item, connected: true, heartbeatUntilMs: now + 200,
    tags: [], capabilities: [],
  }));
  const chosen = selectEnvironment(scope, { ...scope, nowMs: now, revision: 1, candidates,
    complete: true, comparableClocks: true, permitted: candidates.map(row => key(row.environmentId)) });
  assert.equal(chooseLoadBalancedEnvironment(inputs, now), expected);
  assert.equal(chosen.target?.environmentId ?? null, expected);
}

// T3 Tools Inc., projectGrouping.test.ts:25-73. MIT in ../g4/T3-LICENSE.txt.
test("TC12 T3 preferences and stale or saturated exclusions", () => {
  const candidates = [
    { environmentId: "busy", resources: { ...resources, cpuUtilization: 0.9 }, weight: 1 },
    { environmentId: "idle", resources, weight: 1 },
    { environmentId: "preferred", resources: { ...resources, cpuCount: 4 }, weight: 3 },
  ];
  compare(candidates, "preferred");
  compare(candidates.slice(0, 2), "idle");
  compare([
    { environmentId: "stale", resources: { ...resources, sampledAt: now - 15_001 }, weight: 1 },
    { environmentId: "unknown", resources: null, weight: 1 },
    { environmentId: "no-cpu-sample", resources: { ...resources, cpuUtilization: null }, weight: 1 },
    { environmentId: "excluded", resources, weight: 0 },
    { environmentId: "cpu-full", resources: { ...resources, cpuUtilization: 0.95 }, weight: 1 },
    { environmentId: "memory-full", resources: { ...resources, availableMemoryBytes: 100 }, weight: 1 },
  ], null);
});

test("TC12 compare receipt times, numeric ranking, stable ties and always-on precedence", () => {
  const first = { environmentId: "first", resources, weight: 1 };
  const second = { ...first, environmentId: "second" };
  compare([first, second], "first");
  compare([{ ...first, alwaysOn: false }, second], "second");
  compare([{ ...first, weight: 9 }, { ...second, weight: 10 }], "second");
  for (const alwaysOn of [undefined, true, false]) {
    for (const cpuUtilization of [0, 0.2, 0.94, 0.95, null]) {
      for (const availableMemoryBytes of [800, 801, 8000, 16000]) {
        for (const age of [-5001, -5000, 0, 15000, 15001]) {
          const value = { ...second, weight: 3, alwaysOn, receivedAt: now - age,
            resources: { ...resources, sampledAt: 0, cpuUtilization, availableMemoryBytes } };
          compare([first, value]);
          compare([value, first]);
        }
      }
    }
  }
});

test("OR05 a settled predecessor still requires a complete record, a writer fence and new authority", () => {
  const operation = { ...scope, session: "room", task: "job", attempt: "first", requestId: "client",
    inputDigest: sha("review"), target: key("remote") };
  const state = trackRemote(operation);
  const authority = { operation, authorized: true, retryAuthorized: true, writerFenced: true, connectionGeneration: 1 };
  for (const status of ["pending", "dispatched", "failed", "completed", "circuit_broken"]) {
    for (const workerState of [null, "pending", "running", "stopped", "failed", "succeeded", "abandoned"]) {
      for (const taskSettledHere of [0, 1, 2]) {
        const eligible = isRemoteAttemptSettledForRetry({
          status, worker_state: workerState, task_settled_here: taskSettledHere,
        });
        const observation = { kind: "report", sequence: 1, remoteTask: "remote-run", connectionGeneration: 1,
          key: state.key, target: operation.target, complete: true, dispatch: { status, workerState, taskSettledHere } };
        const expected = eligible && status !== "completed" && workerState !== "succeeded";
        assert.equal(reconcileRemote(state, observation, authority).kind === "retry", expected);
        assert.notEqual(reconcileRemote(state, { ...observation, complete: false }, authority).kind, "retry");
        assert.notEqual(reconcileRemote(state, observation, { ...authority, writerFenced: false }).kind, "retry");
        assert.notEqual(reconcileRemote(state, observation, { ...authority, retryAuthorized: false }).kind, "retry");
      }
    }
  }
});
