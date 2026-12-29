import assert from "node:assert/strict";
import { createPaseoApi } from "@getpaseo/client";
// Test-only adapters exported by the pinned Paseo 0.22.4 packages.
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createLifecycleRegistration } from "@getpaseo/plugin/internal/lifecycle";

export function sdkFixture(t) {
  const daemon = new DaemonClient({
    url: "ws://paseo.invalid", clientId: "ak-test", reconnect: { enabled: false },
    transportFactory() { throw new Error("Offline fixture cannot open a transport"); },
  });
  // Exercise the SDK's actual agent handles. Substitute only the daemon call.
  const send = t.mock.method(daemon, "sendAgentMessage", async (_id, _text, options) => ({
    deliveryStatus: "queued", activeTurnBehavior: "queue", messageId: options.messageId,
  }));
  const paseo = createPaseoApi(daemon);
  t.after(async () => { await paseo.dispose(); await daemon.close(); });

  let open;
  const server = createLifecycleRegistration((name, handler) => {
    assert.equal(name, "agent.open.before");
    open = handler;
    return () => { open = undefined; };
  });
  return { server, paseo, send, get open() { return open; } };
}
