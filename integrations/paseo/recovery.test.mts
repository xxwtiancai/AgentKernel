// Real SQLite transactions and Paseo SDK, scripted session and daemon responses.
// A and B run on the same reviewer. B answers first. A waits for an owner
// who changes between turns, then a restart interrupts result delivery.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHost } from "../../examples/sqlite/host.mjs";
import { queueTurn } from "./adapter.mjs";
import { attachReports } from "./report-tool.mts";
import { sdkFixture } from "./sdk-fixture.mts";

test("a handoff and a restart preserve both answers without another provider send", async t => {
  const dir = mkdtempSync(join(tmpdir(), "ak-paseo-"));
  const db = join(dir, "host.db");
  const caps = { routes: ["queue"], lookup: false, dedup: false, cancel: true };
  const targets = {
    lead: { state: "busy", caps },
    next: { state: "busy", caps },
    reviewer: { state: "idle", caps },
  };
  const context = state => ({
    nowMs: 1, capacity: 2, admission: "host", targets,
    eligible: state.tasks.filter(t => t.status === "ready").map(t => t.id),
  });
  let host = openHost(db, "repo", context);
  t.after(() => { host.close(); rmSync(dir, { recursive: true, force: true }); });
  let seq = 0;
  function commit(actor, fact) {
    host.apply({ schema: 1, id: "input-" + ++seq, scope: "repo", actor, fact }, host.read().revision);
  }
  const sdk = sdkFixture(t);
  const detach = attachReports(sdk.server, s => s.agentId === "reviewer", async (agent, report, build) => {
    assert.equal(agent.id, "reviewer");
    assert.ok(["ref/A", "ref/B"].includes(report.result));
    const state = host.read();
    host.apply(build(state), state.revision);
  });
  t.after(detach);
  const { tools: [tool] } = await sdk.open({
    request: { purpose: "interactive", agentId: "reviewer", tools: [],
      capabilities: { tools: true, disabledTools: [] } },
  });
  const report = (invocation, result) => tool.execute(tool.input.parse({
    attempt: invocation.attempt, grant: invocation.grant, result, outcome: "succeeded",
  }), { agent: { id: "reviewer" } });

  async function dispatch(task, grant, attached = []) {
    commit("@host", { kind: "admit", task, grant });
    const action = host.read().pending.find(a => a.intent.grant === grant);
    const claimed = host.claim(action.id, a => a.intent.target === "reviewer");
    const approved = { messageId: "msg-" + grant, text: attached.length ? "Continue: approved" : "Review", attached };
    assert.equal(await queueTurn(sdk.paseo, claimed, approved), undefined);
    const [target, raw, options] = sdk.send.mock.calls.at(-1).arguments;
    assert.equal(target, "reviewer");
    assert.deepEqual(options, { activeTurnBehavior: "queue", messageId: approved.messageId });
    const envelope = JSON.parse(raw);
    assert.equal(envelope.instruction, approved.text);
    assert.equal(envelope.reportTool, tool.name);
    return envelope;
  }

  for (const task of ["A", "B"]) {
    commit("lead", { kind: "submit", task, lane: "lead", to: "reviewer", input: "ref/" + task, after: [] });
  }
  const first = await dispatch("A", "G1");
  const second = await dispatch("B", "G2");
  commit("reviewer", { kind: "park", attempt: first.attempt, grant: "G1",
    open: [{ kind: "question", id: "Q", body: "approve?", to: "lead", followOwner: true }],
    waitFor: [{ kind: "question", id: "Q" }],
  });
  assert.equal((await report(second, "ref/B")).isError, undefined);
  commit("@host", { kind: "release", grant: "G2" });
  commit("lead", { kind: "handoff", task: "A", epoch: 0, to: "next" });
  const reply = from => commit(from, { kind: "post", mail: { kind: "answer",
    task: "A", attempt: first.attempt, id: "approved", from, to: "reviewer", body: "yes", replyTo: "Q" } });
  assert.throws(() => reply("lead"));
  reply("next");

  const resumed = await dispatch("A", "G3", ["approved"]);
  assert.equal(resumed.attempt, first.attempt);
  assert.equal((await report(first, "ref/A")).isError, true);
  assert.equal((await report(resumed, "ref/A")).isError, undefined);
  commit("@host", { kind: "release", grant: "G3" });

  const revision = host.read().revision;
  host.close();
  host = openHost(db, "repo", context);
  assert.equal((await report(resumed, "ref/A")).isError, undefined);
  assert.equal((await report(resumed, "ref/B")).isError, true);
  const saved = host.read();
  assert.equal(saved.revision, revision);
  assert.deepEqual(saved.mail.filter(m => m.kind === "result").map(m => [m.task, m.body, m.to]),
    [["B", "ref/B", "lead"], ["A", "ref/A", "next"]]);
  const wake = saved.pending.find(a => a.intent.kind === "deliver" && a.intent.target === "next");
  targets.next.state = "held";
  assert.equal(host.claim(wake.id, () => true), undefined);
  targets.next.state = "busy";
  assert.equal(host.claim(wake.id, () => true).id, wake.id);
  assert.equal(host.claim(wake.id, () => true), undefined);
  assert.equal(sdk.send.mock.callCount(), 3);
  assert.deepEqual([first, second, resumed].map(s => [s.task, s.grant]),
    [["A", "G1"], ["B", "G2"], ["A", "G3"]]);
});
