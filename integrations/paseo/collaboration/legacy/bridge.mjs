import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openChannel, reviewFacts } from "../managed/review/server/review/channel.mjs";
import { bindOwner, capture } from "./auth.mjs";

const instances = JSON.parse(process.env.AK_REVIEW_INSTANCES);
const directory = join(process.env.PASEO_HOME, "legacy-review");
const senders = new Map();

export function registered(agent) {
  return Object.hasOwn(instances, agent);
}

function withChannel(scope, use) {
  const channel = openChannel(directory, scope);
  try {
    return use(channel);
  } finally {
    channel.close();
  }
}

// Called by the real Session before its receipt lookup. Never accept caller,
// scope or permissions from an RPC argument or an agent-supplied message.
export function captureSender(agent, request, serverId, listClients) {
  if (!registered(agent)) return;
  const check = () => bindOwner(JSON.parse(readFileSync(join(directory, "binding.json"), "utf8")),
    listClients({ includeInternal: true }), serverId);
  const verify = capture(agent, request, check);
  const { owner, scope, managed } = check();
  const { messageId, text } = request;
  if (managed) withChannel(scope, channel => channel.verify(messageId, owner, agent, text));
  const prior = senders.get(messageId);
  if (prior) {
    if (prior.agent !== agent || prior.text !== text || prior.owner !== owner || prior.scope !== scope) {
      throw new Error("Conflicting review sender");
    }
    return;
  }
  senders.set(messageId, { agent, text, owner, scope, verify });
}

export function admission(batch) {
  const agent = batch.recipientId;
  if (!registered(agent)) return batch.admit;
  const sender = senders.get(batch.messageIds[0]);
  if (!sender) throw new Error("Missing live review sender");
  const { owner } = sender.verify(batch);
  process.send?.({ type: "ak:sender", owner, ids: batch.messageIds, agent, body: batch.prompt });
  return () => {
    const { managed, scope, permissions } = sender.verify(batch);
    if (!managed) return batch.admit();
    // Adapt the independently verified owner to the shared channel contract.
    const caller = { account: { id: owner, service: false, permissions } };
    return withChannel(scope, channel =>
      channel.admit({ ...batch, caller }, reviewFacts("@host", agent, instances[agent])));
  };
}
