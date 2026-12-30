import { selectMail, type MailboxSnapshot, type MailQuery, type MailSelection } from "agentkernel-scheduler/v2";

const reader = { scope: "project", actor: "W", generation: 2, instance: "W-7" };
const snapshot: MailboxSnapshot = {
  reader, revision: 12, authorized: true, complete: true, order: "priority",
  entries: ["note", "question"].map((type, sequence) => ({
    scope: reader.scope, id: type, type, to: reader.actor, generation: reader.generation, sequence,
    priority: type === "note" ? "normal" : "urgent", unread: true, visible: true,
  })),
};
const request: MailQuery = { ...reader, revision: 12, types: ["note", "question"], limit: 1 };
const page: MailSelection = selectMail(snapshot, request);
if (page.kind !== "selected" || !page.hasMore || page.messageIds[0] !== "question") {
  throw new Error("Expected the urgent question first");
}
const rest = selectMail(snapshot, { ...request, after: page.next });
if (rest.kind !== "selected" || rest.hasMore || rest.messageIds[0] !== "note") {
  throw new Error("Expected the older note on the next page");
}

function invalidCalls() {
  // @ts-expect-error A mailbox requires a trusted reader.
  selectMail({ ...snapshot, reader: undefined }, request);
  // @ts-expect-error A numeric offset loses the priority boundary.
  selectMail(snapshot, { ...request, after: 1 });
  // @ts-expect-error A partial selection must carry a cursor.
  const missing: MailSelection = { kind: "selected", messageIds: ["one"], hasMore: true };
  void missing;
}
