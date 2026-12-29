import assert from "node:assert/strict";
import test from "node:test";
import { plan } from "agentkernel-scheduler/coordination";
import { attachReports } from "./report-tool.mts";
import { fixture } from "./fixture.mjs";

test("real Paseo tool factory, scripted session open and authenticated report", async () => {
  const { starts, state, context } = fixture();
  let open, committed;
  const server = {
    addHook(name, handler) {
      assert.equal(name, "agent.open.before");
      open = handler;
      return () => { open = undefined; };
    },
  };
  const detach = attachReports(server, s => s.agentId === "reviewer", async (agent, report, build) => {
    assert.equal(agent.id, "reviewer");
    assert.equal(report.result, "artifact/1");
    committed = plan(state, build(state), context).next;
  });
  const request = {
    agentId: "reviewer", purpose: "interactive", tools: [],
    capabilities: { tools: true, disabledTools: [] },
  };
  for (const override of [
    { purpose: "history" }, { agentId: "unrelated" }, { capabilities: { tools: false } },
    { capabilities: { tools: true, disabledTools: ["ak_report"] } },
  ]) assert.equal(await open({ request: { ...request, ...override } }), undefined);

  const attached = await open({ request });
  const [tool] = attached.tools;
  assert.equal(tool.name, "ak_report");
  assert.equal(await open({ request: attached }), undefined);
  const report = { attempt: starts[1].intent.attempt, grant: starts[1].intent.grant,
    result: "artifact/1", outcome: "succeeded" };
  assert.equal(tool.input.safeParse({ ...report, actor: "reviewer" }).success, false);
  const rejected = await tool.execute(report, { agent: { id: "lead" } });
  assert.equal(rejected.isError, true);
  assert.equal(committed, undefined);
  await tool.execute(tool.input.parse(report), { agent: { id: "reviewer" } });
  assert.equal(committed.tasks.find(t => t.id === "b").result, "artifact/1");
  assert.equal(committed.tasks.find(t => t.id === "a").status, "active");
  detach();
  assert.equal(open, undefined);
});
