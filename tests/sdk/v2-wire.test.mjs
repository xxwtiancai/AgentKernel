import assert from "node:assert/strict";
import test from "node:test";
import { canonical, decodeEvent } from "agentkernel-scheduler/v2";

const event = fact => ({ schema: 2, id: "9007199254740993", scope: "工作区🌲", actor: "owner", fact });
const submit = { kind: "submit", task: "b", lane: "one", to: "worker", input: "", after: ["a"] };
const report = { kind: "report", attempt: "a", grant: "g", result: "r", outcome: "succeeded" };

test("M20.5 stable JSON preserves text, null, list order and literal numeric keys", () => {
  const value = { z: ["中文🌲", null, 0.25, true], a: { 2: "second", 10: "first" } };
  assert.equal(canonical(value), '{"a":{"10":"first","2":"second"},"z":["中文🌲",null,0.25,true]}');
  assert.equal(canonical("a\nb"), '"a\\nb"');
  assert.notEqual(canonical({ x: null }), canonical({}));
  assert.notEqual(canonical("é"), canonical("e\u0301"));
  const shared = { a: 1 };
  assert.equal(canonical([shared, shared]), '[{"a":1},{"a":1}]');
  assert.equal(canonical(JSON.parse('{"__proto__":1}')), '{"__proto__":1}');
});

test("M20.5 no silent omission, rounding or user code during serialization", () => {
  let called = false;
  const cycle = {};
  cycle.self = cycle;
  const sparse = Array(1);
  const getter = { get secret() { called = true; return "value"; } };
  for (const bad of [
    NaN, Infinity, 9007199254740992, 1n, undefined, () => {}, Symbol(), "\udc00", { ["\ud800"]: 0 },
    { x: undefined }, [undefined], sparse, Object.assign([], { extra: 1 }), { [Symbol()]: 0 },
    Object.defineProperty({}, "hidden", { value: 1 }), getter, cycle, new Set(), new Date(),
    { toJSON() { called = true; return {}; } },
  ]) assert.throws(() => canonical(bad), TypeError);
  assert.equal(called, false);
});

test("M20.5 decodes a detached v2 event and preserves large string IDs", () => {
  const input = event({ ...submit, version: "v2", displayParent: "tag",
    requires: [{ task: "r", condition: "approved", version: "v1" }] });
  const decoded = decodeEvent(input);
  assert.deepEqual(decoded, input);
  input.fact.requires[0].version = "v3";
  assert.equal(decoded.fact.requires[0].version, "v1");
  assert.equal(canonical(decodeEvent({ ...event({ kind: "tick" }), actor: "@host" })),
    '{"actor":"@host","fact":{"kind":"tick"},"id":"9007199254740993","schema":2,"scope":"工作区🌲"}');
});

test("M20.5 managed commands require every identity field and a supported version", () => {
  const sample = event(report);
  for (const key of Object.keys(sample)) {
    const incomplete = { ...sample };
    delete incomplete[key];
    assert.throws(() => decodeEvent(incomplete), TypeError);
  }
  for (const bad of [null, 1, 3, "2"]) assert.throws(() => decodeEvent({ ...sample, schema: bad }), TypeError);
  for (const id of [null, " ", 1, ""]) assert.throws(() => decodeEvent({ ...sample, id }), TypeError);
  const { grant, ...unbound } = report;
  assert.throws(() => decodeEvent(event(unbound)), TypeError);
  assert.deepEqual(decodeEvent(sample), sample);
});

test("F18 rejects unknown actions and invalid nested variants before any write", () => {
  const park = { kind: "park", attempt: "a", grant: "g", open: [],
    waitFor: [{ kind: "question", id: "q" }] };
  const note = { kind: "note", from: "x", to: "y", id: "m", body: "" };
  for (const fact of [
    { kind: "admit", task: "t", grant: "g" }, { kind: "future" }, { kind: "__proto__" },
    { kind: "tick", start: true }, { kind: "release", grant: null },
    { kind: "post", mail: { ...note, kind: "answer", task: "t", attempt: "x" } },
    { kind: "post", mail: { ...note, kind: "result" } },
    { ...park, open: [{ kind: "task", id: "new", input: "", after: [] }] },
    { ...park, waitFor: [{ kind: "timer", id: "t" }] },
    { ...submit, after: [42] }, { ...submit, requires: [{ task: "a", version: "v", condition: "done" }] },
    { kind: "stop", task: "b", epoch: -1 }, { kind: "hold", id: "reason", task: "t", epoch: 0.5 },
    { kind: "receipt", action: "a", evidence: "seen" }, { ...report, outcome: "approved" },
  ]) assert.throws(() => decodeEvent(event(fact)), TypeError);
  for (const fact of [
    park, { kind: "post", mail: note }, { kind: "gate", id: "q", epoch: 0, task: "t", to: "A" },
    { kind: "resolve", id: "q", body: "" }, { kind: "unhold", id: "r", task: "t", epoch: 0 },
    { kind: "verdict", task: "t", version: "v", attempt: "a", grant: "g", decision: "reject" },
  ]) assert.deepEqual(decodeEvent(event(fact)), event(fact));
});
