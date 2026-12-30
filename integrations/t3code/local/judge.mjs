import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const off = ["native", 0];
const active = ["managed", 1];
const restored = ["native", 2];
const observing = ["shadow", 1];
const programs = {
  off: [off, off, off],
  shadow: [observing, observing, observing],
  managed: [active, active, active],
  disabled: [restored, restored, restored],
  race: [active, restored, restored, restored],
  drain: [active, restored, restored],
};

function expected(mode) {
  const steps = programs[mode];
  return {
    mode, native: steps.filter(([name]) => name !== "managed").length,
    commands: 1, ended: true,
    decisions: steps.map(([name, epoch], i) => ({
      mode: name, epoch, dispatch: i < steps.length - 2,
      ...(name === "shadow" && { agrees: true }),
    })),
  };
}

function check(native, result, mode) {
  const { local, received, ...record } = result;
  assert.ok(Object.hasOwn(programs, mode));
  assert.deepEqual(local, expected(mode));
  assert.deepEqual(received, programs[mode].map(() => "message_text"));
  assert.deepEqual({ ...record, received: received.slice(0, 1) }, native);
}

const [folder] = process.argv.slice(2);
if (!folder) {
  const native = { received: ["message_text"], dispatched: ["queue_after_active"], sameBinding: true };
  const sample = { ...native, local: expected("managed"), received: Array(3).fill("message_text") };
  check(native, sample, "managed");
  const faults = [
    r => r.local.native++,
    r => r.local.commands++,
    r => { r.local.decisions[1].dispatch = true; },
    r => { r.local.decisions[0].mode = "native"; },
    r => { r.local.ended = false; },
    r => r.received.pop(),
    r => r.dispatched.push("queue_after_active"),
    r => { r.sameBinding = false; },
    r => { r.local.decisions[2].epoch = 0; },
  ];
  for (const fault of faults) {
    const copy = structuredClone(sample);
    fault(copy);
    assert.throws(() => check(native, copy, "managed"), assert.AssertionError);
  }
  console.log(JSON.stringify({ accepted: 1, rejected: faults.length }));
} else {
  const read = name => JSON.parse(readFileSync(folder + "/t3-" + name + ".json", "utf8"));
  const native = read("native");
  for (const mode of Object.keys(programs)) check(native, read("local-" + mode), mode);
  console.log(JSON.stringify({ path: "TC07", host: "d162d2b4", observed: Object.keys(programs),
    receipt: "queued parent message", producer: "T3", planner: "delivery eligibility" }));
}
