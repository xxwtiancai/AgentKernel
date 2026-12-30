import type { Domain, DomainEvent, SubscriptionFact, SubscriptionState } from "agentkernel-scheduler/v2";

const listen = {
  kind: "subscribe", id: "watch-build", source: "builder", outcomes: ["succeeded", "failed"],
  mode: "continuous", limit: 3,
} as const satisfies SubscriptionFact;

const command: DomainEvent = {
  schema: 2, scope: "team", actor: "reviewer", id: "listen", fact: listen,
};

function pending(state: Domain) {
  const subscriptions: SubscriptionState | undefined = state.subscriptions;
  return subscriptions?.batches.filter(item => item.state === "pending") ?? [];
}

function disallow() {
  // @ts-expect-error The authenticated actor is the subscriber.
  const forged: SubscriptionFact = { ...listen, subscriber: "other" };
  // @ts-expect-error A pending attempt has no terminal outcome.
  const active: SubscriptionFact = { ...listen, outcomes: ["active"] };
  void [forged, active];
}
void [command, pending, disallow];
