import assert from "node:assert/strict";
import test from "node:test";
import { selectMail } from "agentkernel-scheduler/v2";

const reader = { scope: "team", actor: "editor", generation: 2, instance: "device-1" };
const query = { ...reader, revision: 10, limit: 2, types: ["note", "question", "result"] };
const envelope = (id, sequence, priority = "normal", type = "note", extra = {}) => ({
  id, sequence, priority, type, scope: reader.scope, to: reader.actor, generation: reader.generation,
  unread: true, visible: true, ...extra,
});
const snapshot = (entries, extra = {}) => ({
  reader, revision: 10, authorized: true, complete: true, order: "priority", entries, ...extra,
});

test("OR08 priority chooses a bounded batch, then arrival order governs delivery and resume", () => {
  const backlog = Array.from({ length: 60 }, (_, i) => envelope("n" + (i + 1), i + 1));
  const inbox = snapshot([...backlog,
    envelope("h1", 61, "high", "question"), envelope("u1", 62, "urgent", "result"),
    envelope("h2", 63, "high", "note"), envelope("u2", 64, "urgent", "question"),
    envelope("n61", 65),
  ]);
  const before = structuredClone(inbox);
  const first = selectMail(inbox, { ...query, limit: 6 });
  assert.equal(first.kind, "selected");
  assert.deepEqual(first.messageIds, ["n1", "n2", "h1", "u1", "h2", "u2"]);
  assert.equal(first.hasMore, true);
  const second = selectMail(inbox, { ...query, after: first.next });
  assert.deepEqual(second.messageIds, ["n3", "n4"]);
  assert.deepEqual(inbox, before);
  assert.deepEqual(selectMail(inbox, { ...query, limit: 6 }), first);
  assert.deepEqual(selectMail({ ...inbox, order: "fifo" }, query).messageIds, ["n1", "n2"]);
});

test("M04.3 merge by type ignores repeated filters and pages across priority boundaries", () => {
  const inbox = snapshot([
    envelope("h3", 5, "high"), envelope("u1", 6, "urgent", "result"), envelope("n3", 7),
    envelope("h1", 3, "high", "result"), envelope("n2", 2), envelope("n1", 1),
    envelope("h2", 4, "high"), envelope("other", 8, "urgent", "question"),
  ]);
  const filtered = { ...query, types: ["note", "result", "note"] };
  let page = selectMail(inbox, filtered);
  for (const expected of [["h1", "u1"], ["h2", "h3"], ["n1", "n2"]]) {
    assert.equal(page.kind, "selected");
    assert.deepEqual(page.messageIds, expected);
    assert.equal(page.hasMore, true);
    assert.ok(page.next);
    page = selectMail(inbox, { ...filtered, types: ["result", "note"], after: structuredClone(page.next) });
  }
  assert.deepEqual(page, { kind: "selected", messageIds: ["n3"], hasMore: false });
  assert.deepEqual(selectMail(inbox, { ...query, types: ["question"] }),
    { kind: "selected", messageIds: ["other"], hasMore: false });
  assert.deepEqual(selectMail(inbox, { ...query, types: [] }),
    { kind: "selected", messageIds: [], hasMore: false });
});

test("M04.5 the read grant, recipient generation and message visibility all constrain preview", () => {
  const inbox = snapshot([
    envelope("peer", 1, "urgent", "note", { to: "other" }),
    envelope("old", 2, "urgent", "note", { generation: 1 }),
    envelope("secret", 3, "urgent", "note", { visible: false }),
    envelope("read", 4, "urgent", "note", { unread: false }),
    envelope("other-team", 5, "urgent", "note", { scope: "elsewhere" }),
    { ...envelope("mine", 6), get body() { throw new Error("unexpected body read"); } },
  ]);
  assert.deepEqual(selectMail(inbox, query), { kind: "selected", messageIds: ["mine"], hasMore: false });
  for (const change of [{ scope: "another" }, { actor: "other" }, { generation: 1 }, { instance: "device-2" }]) {
    assert.deepEqual(selectMail(inbox, { ...query, ...change }), { kind: "unknown", reason: "authority" });
  }
  assert.deepEqual(selectMail({ ...inbox, authorized: false }, query), { kind: "unknown", reason: "authority" });
});

test("M05.2 an invalid position or incomplete snapshot cannot masquerade as an empty page", () => {
  const first = envelope("first", 0);
  const inbox = snapshot([first, envelope("second", 1), envelope("third", 2)]);
  for (const extra of [
    { id: "first" }, { sequence: 0 }, { sequence: -1 }, { sequence: 1.5 }, { sequence: 2 ** 53 },
    { type: "" }, { priority: "constructor" }, { unread: undefined }, { visible: undefined },
  ]) {
    const invalid = snapshot([first, envelope("other", 1, "normal", "note", extra)]);
    assert.deepEqual(selectMail(invalid, query), { kind: "unknown", reason: "invalid" });
  }
  for (const limit of [0, -1, 0.5, NaN, 2 ** 53]) {
    assert.deepEqual(selectMail(inbox, { ...query, limit }), { kind: "unknown", reason: "invalid" });
  }
  assert.deepEqual(selectMail({ ...inbox, complete: false }, query), { kind: "unknown", reason: "incomplete" });
  assert.deepEqual(selectMail(inbox, { ...query, revision: 9 }), { kind: "unknown", reason: "stale" });
});

test("M04.5 a hidden row cannot share a visible item's identity or its position", () => {
  for (const [id, sequence] of [["public", 2], ["private", 1]]) {
    const hidden = { ...envelope(id, sequence), visible: false,
      get body() { throw new Error("hidden content"); },
      get type() { throw new Error("hidden metadata"); } };
    const visible = envelope("public", 1);
    for (const rows of [[hidden, visible], [visible, hidden]]) {
      assert.deepEqual(selectMail(snapshot(rows), query), { kind: "unknown", reason: "invalid" });
    }
  }
});

test("M04.3 continuation cannot cross readers, filters, revisions or channel order", () => {
  const inbox = snapshot([envelope("one", 1), envelope("two", 2), envelope("three", 3)]);
  const { next } = selectMail(inbox, query);
  const after = { ...query, after: next };
  assert.ok(next);
  for (const [source, request] of [
    [{ ...inbox, order: "fifo" }, after],
    [{ ...inbox, revision: 11 }, { ...after, revision: 11 }],
    [inbox, { ...after, types: ["note"] }],
    [inbox, { ...after, after: "missing" }],
    [{ ...inbox, reader: { ...reader, instance: "other" } }, { ...after, instance: "other" }],
  ]) assert.deepEqual(selectMail(source, request), { kind: "unknown", reason: "stale" });
});
