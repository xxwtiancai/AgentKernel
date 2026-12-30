import {
  readInbox, type Domain, type DomainEvent, type Facts, type InboxQuery, type InboxReceipt,
} from "agentkernel-scheduler/v2";

function sample(state: Domain, facts: Facts, query: InboxQuery) {
  const page = readInbox(state, query, facts);
  const marks: readonly InboxReceipt[] = state.inbox ?? [];
  if (page.kind === "unknown") {
    // @ts-expect-error No body is available without a scoped page.
    return page.items;
  }
  const confirm = {
    kind: "inbox", operation: "confirm", messages: page.items.map(m => m.id), revision: page.revision,
  } satisfies DomainEvent["fact"];
  if (page.hasMore) readInbox(state, { ...query, after: page.next }, facts);
  // @ts-expect-error Body search requires an explicit body query.
  readInbox(state, { ...query, bodies: false, contains: "private" }, facts);
  // @ts-expect-error The sender cannot select the party whose confirmation is recorded.
  const impersonation: DomainEvent["fact"] = { ...confirm, actor: "peer" };
  return { marks, confirm, impersonation };
}
void sample;
