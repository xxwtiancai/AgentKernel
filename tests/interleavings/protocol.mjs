import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const contract = {
  name: "C05/v1",
  seeds: Array.from({ length: 100 }, (_, i) => i),
  random: "xorshift32, initial = seed + 1, modulo ready count",
  groups: 10, events: 100, maxDecisions: 1000, stepMs: 10, recoveryMs: 60000,
  responses: {
    submit: "one new runnable side task",
    depend: "one blocked task depending on the unfinished root",
    ask: "one question to the current owner",
    park: "the root yields its grant until the exact reply is present",
    reply: "one answer, even if it precedes park",
    duplicate: "duplicate with no actions or revision change",
    handoff: "increment the owner epoch and redirect any unanswered question",
    stop: "cancel only the side task, retain capacity while uncertain",
    release: "return one finished side grant",
    report: "notify the side owner once, or archive after cancellation",
    tick: "resume root with its answer and start the side task exactly once",
  },
};

export function schedule(seed) {
  assert.ok(contract.seeds.includes(seed));
  let x = seed + 1;
  function pick(count) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) % count;
  }
  const rows = [];
  for (let round = 0; round < contract.groups; round++) {
    // Every seed has at least one completed and one cancelled side task.
    const cancel = round === 1 || (round > 1 && pick(2) === 1);
    const dependencies = {
      submit: [], depend: [], ask: [], park: ["ask"], handoff: [], reply: ["ask"],
      duplicate: ["reply"], tick: ["submit", "park", "handoff", "reply"],
      ...(cancel ? { stop: ["tick"], report: ["stop"] } : { report: ["tick"], release: ["report"] }),
    };
    while (Object.keys(dependencies).length) {
      const eligible = Object.keys(dependencies).filter(op =>
        dependencies[op].every(prior => !(prior in dependencies)));
      assert.ok(eligible.length);
      const op = eligible[pick(eligible.length)];
      delete dependencies[op];
      rows.push({ step: rows.length + 1, round, op, cancel });
    }
  }
  return rows;
}

export function checkStep(outcome, actual, effects, planned, grants, capacity) {
  assert.equal(actual, outcome, "decision outcome");
  assert.deepEqual([...planned].sort(), [...effects].sort(), "planned operations");
  assert.ok(Number.isSafeInteger(grants) && grants >= 0 && grants <= capacity, "grant limit");
}

export function audit(expected, observed) {
  assert.ok(observed.every(row => typeof row.id === "string" && row.id.length > 0), "operation identity");
  assert.equal(new Set(observed.map(row => row.id)).size, observed.length, "duplicate external effect");
  assert.deepEqual(observed.map(row => row.effect), expected, "receiver history");
}

// A complete pass at width one establishes 1-minimality, not global minimality.
export async function minimize(rows, reproduces) {
  for (let n = 2; rows.length; ) {
    const width = Math.ceil(rows.length / n);
    let reduced = false;
    for (let i = 0; i < rows.length; i += width) {
      const attempt = [...rows.slice(0, i), ...rows.slice(i + width)];
      if (await reproduces(attempt)) {
        rows = attempt;
        n = Math.max(2, n - 1);
        reduced = true;
        break;
      }
    }
    if (reduced) continue;
    if (width === 1) break;
    n = Math.min(rows.length, n * 2);
  }
  return rows;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const inputs = contract.seeds.map(seed => ({ seed, rows: schedule(seed) }));
  writeFileSync(process.argv[2], JSON.stringify({ contract, inputs }) + "\n", { flag: "wx" });
}
