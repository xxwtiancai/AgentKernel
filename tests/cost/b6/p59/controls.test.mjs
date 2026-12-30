import assert from "node:assert/strict";
import test from "node:test";
import { expected, inspect } from "./judge.mjs";

function sample(interrupted) {
  const entries = Object.entries(expected(interrupted)).map(([stage, observation], i) => [stage, {
    pid: 100 + i,
    status: stage === "interrupted" ? null : 0,
    signal: stage === "interrupted" ? "SIGKILL" : null,
    observed: structuredClone(observation),
  }]);
  return Object.fromEntries(entries);
}

for (const crash of [false, true]) {
  test("F18 the observer accepts a complete " + (crash ? "interrupted" : "normal") + " record", () => {
    assert.deepEqual(inspect(sample(crash), crash), {
      interruptions: Number(crash), appends: 3, reads: 3, quarantine: 4,
    });
  });
}

const damage = {
  lostOffline: s => delete s.offline.observed.pending["02-request.json"],
  lostLegacy: s => s.online.observed.inbox.shift(),
  lostBrokenBytes: s => { s.offline.observed.quarantine["00-broken.json"] = ""; },
  crossOrigin: s => { s.online.observed.inbox[1].from = "other"; },
  unreadClaim: s => s.online.observed.reads.push(s.online.observed.inbox[1]),
  missedCrash: s => { s.interrupted.signal = null; },
  earlyRemoval: s => { s.interrupted.observed.pending = {}; },
  duplicateAppend: s => s.replay.observed.appended.push(s.replay.observed.appended[1]),
  overwritten: s => { s.replay.observed.inbox[1].body = "7 x 126"; },
  ignoredConflict: s => delete s.replay.observed.quarantine["05-conflict.json"],
  replyToNote: s => { s.read.observed.reads[2].replyTo = "currency"; },
  wrongTotal: s => { s.read.observed.reads[2].body = "874"; },
  missingConsumer: s => delete s.read,
  lostRead: s => s.read.observed.reads.pop(),
  sameProcess: s => { s.online.pid = s.offline.pid; },
  allDenied: s => { s.read.observed.inbox = []; },
};

for (const [name, mutate] of Object.entries(damage)) {
  test("F18 rejects " + name, () => {
    const stages = sample(true);
    mutate(stages);
    assert.throws(() => inspect(stages, true), assert.AssertionError);
  });
}
