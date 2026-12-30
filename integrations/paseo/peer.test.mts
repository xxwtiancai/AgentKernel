import assert from "node:assert/strict";
import test from "node:test";
import { plan } from "agentkernel-scheduler/coordination";
import { attachReports } from "./report-tool.mts";
import { queueTurn } from "./adapter.mjs";
import { fixture } from "./fixture.mjs";
import { sdkFixture } from "./sdk-fixture.mts";

test("Paseo SDK forwards the host message ID and an ambiguous send stays unknown", async t => {
  const { starts: [action] } = fixture();
  const { paseo, send } = sdkFixture(t);
  send.mock.mockImplementationOnce(async () => { throw new Error("response lost"); });
  const receipt = await queueTurn(paseo, action, { text: "Review", messageId: "first" });
  assert.deepEqual(receipt, { kind: "receipt", action: action.id, evidence: "unknown" });
  assert.equal(send.mock.callCount(), 1);
  const [id, raw, options] = send.mock.calls[0].arguments;
  assert.equal(id, action.intent.target);
  assert.equal(JSON.parse(raw).grant, action.intent.grant);
  assert.deepEqual(options, { messageId: "first", activeTurnBehavior: "queue" });
});

test("real Paseo lifecycle registration and tool factory with a scripted session", async t => {
  const { starts, state, context } = fixture();
  const sdk = sdkFixture(t);
  let committed;
  const detach = attachReports(sdk.server, s => s.agentId === "reviewer", async (agent, report, build) => {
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
  ]) assert.equal(await sdk.open({ request: { ...request, ...override } }), undefined);

  const attached = await sdk.open({ request });
  const [tool] = attached.tools;
  assert.equal(tool.name, "ak_report");
  assert.equal(await sdk.open({ request: attached }), undefined);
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
  assert.equal(sdk.open, undefined);
});
