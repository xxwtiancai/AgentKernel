import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Scheduler } from "agentkernel-scheduler";
import { checkHandoff, verify, verifyProcesses } from "./contract.mjs";
import { openHost } from "./host.mjs";
import { open } from "./native/index.mjs";

const dir = process.env.B1_OUT ?? mkdtempSync(join(tmpdir(), "b1-"));
mkdirSync(dir, { recursive: true });
const digest = url => createHash("sha256").update(readFileSync(url)).digest("hex");

test("A0 uses the original host and planner", () => {
  assert.equal(digest(new URL("./host.mjs", import.meta.url)),
    "a3d86838a2aa1f06f059a714c1be9fb80cd3b7b4184f051ce99eacc42ece646e");
  assert.equal(digest(new URL("./node_modules/agentkernel-scheduler/packages/core/plan.js", import.meta.url)),
    "7da25917039e55259d3e8eb8fe0b0ba7d08c7fc34ad9c74033c4660fa476d89c");
});

test("The observer rejects missing, duplicated, swapped, stale, denied and unknown traces", () => {
  const input = artifact => JSON.stringify({ text: "review", artifact });
  const turn = (id, task, attempt, messages) => ({ id, kind: messages ? "resume" : "start", input: input(task),
    task, attempt, grant: id, target: "W", messages });
  const sent = (id, target, kind, body) => ({ id, kind: "deliver", target, mail: { kind, body } });
  const answer = { id: "answer", replyTo: "Q1", kind: "answer",
    body: JSON.stringify({ text: "confirmed", artifact: "T1" }) };
  const trace = [turn("G1", "T1", "E1"), sent("q", "A", "question", "OK?"),
    turn("G2", "T2", "E2"), sent("r", "A", "result", "R2"), sent("n", "W", "note", "unrelated"),
    sent("q2", "B", "question", "OK?"), turn("G3", "T1", "E1", [answer]), sent("r2", "B", "result", "R1")];
  checkHandoff(trace);
  for (const wrong of [
    [], trace.slice(1), trace.concat(trace[0]), trace.map(t => ({ ...t, kind: "unknown" })),
    trace.with(2, trace[1]).with(1, trace[2]),
    trace.with(3, trace[7]).with(7, trace[3]), trace.with(6, { ...trace[6], grant: "G1" }),
    trace.with(6, { ...trace[6], messages: [{ ...answer, replyTo: "Q2" }] }),
    trace.with(7, { ...trace[7], target: "A" }),
  ]) assert.throws(() => checkHandoff(wrong), assert.AssertionError);
});

test("A0 runs the callback, checks the question, and still accepts a crossed artifact", async () => {
  const scheduler = new Scheduler(1);
  const target = { state: "idle", caps: { routes: ["queue"], lookup: true, dedup: true, cancel: true } };
  const host = openHost(join(dir, "a0"), "scope", () => ({
    capacity: 1, nowMs: 0, targets: { A: target, W: target }, eligible: ["T1"], admission: "kernel",
  }));
  const apply = (actor, id, fact) =>
    host.apply({ scope: "scope", schema: 1, actor, id, fact }, host.read().revision);
  try {
    apply("A", "submit", { kind: "submit", task: "T1", to: "W", lane: "A", after: [],
      input: JSON.stringify({ text: "review", artifact: "T1" }) });
    const { attempt, grant } = host.claim(host.read().pending[0].id, () => true).intent;
    const question = await scheduler.run("W", async () => ({ kind: "question", id: "Q1",
      to: "A", body: "OK?", followOwner: true }));
    apply("W", "park", { kind: "park", grant, attempt, open: [question],
      waitFor: [{ kind: "question", id: "Q1" }] });
    const reply = replyTo => ({ kind: "post", mail: { kind: "answer", id: "cross", from: "A", to: "W",
      task: "T1", attempt, replyTo, body: JSON.stringify({ text: "confirmed", artifact: "T2" }) } });
    assert.throws(() => apply("A", "unknown", reply("Q2")));
    apply("A", "wrong-v1", reply("Q1"));
    assert.equal(host.read().pending.some(a => a.intent.kind === "resume" && a.intent.task === "T1"), true);
    assert.equal(scheduler.status().used, 0);
  } finally {
    host.close();
  }
});

test("A1 enforces the small-project business contract", () => verify(open, dir));

test("A1 recovers both endings after SIGKILL and admits one competing process", () =>
  verifyProcesses(new URL("./native/index.mjs", import.meta.url), dir));
