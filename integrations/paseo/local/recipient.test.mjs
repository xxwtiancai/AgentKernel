import assert from "node:assert/strict";
import test from "node:test";
import { computeNotificationPlan, PRESENCE_THRESHOLD_MS as expiry } from "./src/server/agent-attention-policy.ts";
import { notificationPolicy } from "./src/server/ak-notifications.ts";

const pluginId = "acme-updates";
const event = { type: "plugin.notification", payload: { pluginId } };
const focused = { kind: "agent", id: "a" };
const source = (lastActivityAtMs, appVisible = false, focusedAgentId = null) => ({
  lastActivityAtMs, appVisible, focusedAgentId, focusedTerminalId: null,
});
const frame = (...allStates) => ({ allStates, focusTarget: focused, pushEligible: true, nowMs: 500000 });

test("A second device cannot alert an account that is looking at the target", () => {
  const policy = notificationPolicy(pluginId, "managed");
  const native = () => assert.fail("Both paths decided");
  const states = [source(null), source(500000 - expiry - 1), source(500000 - expiry),
    source(499990), source(499990, true, "a"), source(500000, false, "a"), source(500100, true, "b")];
  for (const left of states) for (const right of states) {
    for (const focusTarget of [null, focused]) for (const pushEligible of [false, true]) {
      const input = Object.freeze({ ...frame(left, right), focusTarget, pushEligible });
      const before = structuredClone(input);
      const decision = policy.choose(event, "account", input, expiry, native);
      assert.deepEqual(decision, computeNotificationPlan(input));
      assert.deepEqual(input, before);
    }
  }
  assert.deepEqual(policy.choose(event, "account", frame(), expiry, native), {
    inAppRecipientIndex: null, shouldPush: true, suppressedByFocus: false,
  });
});

test("Shadow can disagree without changing the decision, managed and native never both run", () => {
  const policy = notificationPolicy(pluginId);
  const input = frame(source(499999), source(500000));
  const override = { inAppRecipientIndex: 0, shouldPush: false, suppressedByFocus: false };
  let count = 0;
  const choose = (item = event) => policy.choose(item, "account", input, expiry, () => {
    count++;
    return override;
  });
  assert.equal(choose(), override);
  assert.equal(policy.switchMode(0, "shadow"), 1);
  assert.equal(choose(), override);
  assert.equal(count, 2);
  assert.equal(policy.choose(event, "", input, expiry, () => override), override);
  assert.equal(policy.switchMode(1, "managed"), 2);
  assert.equal(choose().inAppRecipientIndex, 1);
  assert.equal(count, 2);
  assert.equal(choose({ type: "terminal_attention_required" }), override);
  assert.equal(choose({ type: event.type, payload: { pluginId: "other" } }), override);
  assert.equal(count, 4);
  assert.throws(() => policy.switchMode(1, "native"), { code: "stale" });
  assert.throws(() => policy.switchMode(2, "unexpected"), TypeError);
  assert.equal(choose().inAppRecipientIndex, 1);
  assert.equal(count, 4);
  assert.equal(policy.switchMode(2, "native"), 3);
  assert.equal(choose(), override);
  assert.equal(count, 5);
  assert.throws(() => notificationPolicy(undefined, "managed"), TypeError);
});

test("A reconfiguration during selection invalidates its result", () => {
  const policy = notificationPolicy(pluginId, "managed");
  const input = frame(source(500000));
  Object.defineProperty(input.allStates[0], "appVisible", { get() {
    policy.switchMode(0, "native");
    return true;
  } });
  assert.throws(() => policy.choose(event, "account", input, expiry, computeNotificationPlan), { code: "stale" });
});
