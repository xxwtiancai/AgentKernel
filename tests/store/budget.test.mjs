import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openAllocator, openBudget, transaction } from "agentkernel-scheduler/sqlite";

const account = "org/billing";
const identity = (scope = "A") => ({
  scope, holder: "turn-" + scope, instance: "worker-" + scope, authorized: true, account,
  enforced: ["requests", "tokens", "turns", "costMicros", "durationMs", "contextTokens"],
});
const request = scope => ({
  id: scope, scope, holder: "turn-" + scope, instance: "worker-" + scope, parent: "p", tenant: scope,
  enqueuedAtMs: 0, needs: [{ pool: "model", units: 1 }],
});
const grant = (id, scope = "A") => ({ id, request: request(scope), expiresAtMs: 10_000 });
const hard = (metric, limit) => ({ metric, mode: "hard", limit });
const user = identity();
const price = costMicros => ({ ceiling: { costMicros } });

function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), "ak-cost-"));
  const path = join(directory, "work.sqlite");
  const connections = new Set();
  t.after(() => {
    for (const db of connections) if (db.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  function connect() {
    const db = new DatabaseSync(path);
    db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
    connections.add(db);
    return db;
  }
  return { connect, path, ledger: join(directory, "effects.jsonl") };
}

test("F08 a soft time warning, a gateway refusal and an enforced cost limit have different effects", t => {
  const db = setup(t).connect();
  const rules = [{ metric: "durationMs", mode: "warn", limit: 100 },
    { metric: "costMicros", mode: "spend", limit: 30 }, hard("costMicros", 10)];
  const budget = openBudget(db, account, rules);
  const current = { ...user, spend: { costMicros: 29, validUntilMs: 30 } };
  const ticket = grant("one");
  const offer = { ...price(8), estimate: { costMicros: 1, durationMs: 120 } };
  const spent = { ...user, spend: { costMicros: 30, validUntilMs: 30 } };
  assert.deepEqual(budget.reserve(ticket, offer, 0, user).blocked, [{ metric: "costMicros", code: "unknown" }]);
  assert.equal(budget.reserve(ticket, offer, 0, spent).status, "denied");
  assert.equal(budget.reserve(ticket, offer, 0, { ...current, enforced: [] }).blocked[0].code, "unenforced");
  assert.equal(budget.reserve(ticket, { estimate: offer.estimate }, 0, current).blocked[0].code, "unknown");
  assert.deepEqual(budget.reserve(ticket, offer, 1, current), {
    status: "reserved", blocked: [], warnings: [{ metric: "durationMs", code: "limit" }],
  });
  assert.equal(budget.claim(ticket, 2, spent), false);
  assert.equal(budget.claim(ticket, 2, current), true);
  assert.equal(budget.claim(ticket, 2, current), false);
  assert.equal(budget.reserve(grant("too-much"), price(3), 2, current).status, "denied");
  assert.equal(budget.observe(ticket, { durationMs: 130 }, 3, user), true);
  assert.equal(budget.lookup(ticket.id).phase, "partial");
  const [time, , money] = budget.read(3);
  assert.deepEqual([time.charged, money.held, money.estimated, money.charged], [130, 8, 1, 0]);
  assert.equal(budget.observe(ticket, { costMicros: 3 }, 5, user), true);
  assert.equal(budget.lookup(ticket.id).phase, "settled");
  assert.equal(budget.observe(ticket, { costMicros: 3 }, 6, user), false);
  assert.throws(() => budget.observe(ticket, { costMicros: 2 }, 6, user));
  assert.equal(budget.reserve(grant("new"), price(7), 7, current).status, "reserved");
  assert.equal(budget.reserve(grant("expired"), price(0), 30, current).blocked[0].code, "unknown");
});

test("F08 a lost reply survives a restart and cannot be reconciled from another instance or account", t => {
  const { connect } = setup(t);
  const rules = [hard("tokens", 100), hard("turns", 2)];
  const a = grant("A"), b = grant("B", "B");
  const first = connect();
  const budget = openBudget(first, account, rules);
  const quote = { ceiling: { tokens: 90, turns: 1 } };
  assert.equal(budget.reserve(a, quote, 10, user).status, "reserved");
  assert.equal(budget.reserve(a, quote, 10, user).status, "duplicate");
  assert.throws(() => budget.reserve(a, { ceiling: { tokens: 10, turns: 1 } }, 10, user));
  assert.equal(budget.claim(a, 11, user), true);
  assert.equal(budget.observe(a, "unknown", 12, user), true);
  first.close();
  const db = connect();
  const after = openBudget(db, account, rules);
  const fresh = identity("B");
  assert.equal(after.read(20)[0].unknown, 1);
  assert.equal(after.reserve(b, quote, 20, fresh).status, "denied");
  for (const change of [{ account: "elsewhere" }, { authorized: false }, { scope: "B" }, { holder: "other" },
    { instance: "worker-2" }]) {
    assert.throws(() => after.observe(a, "not-started", 21, { ...user, ...change }));
  }
  assert.throws(() => after.observe({ ...a, expiresAtMs: 26 }, "not-started", 21, user));
  assert.throws(() => openBudget(db, account, [hard("tokens", 1000)]));
  const other = openBudget(db, "other", rules);
  assert.throws(() => other.reserve(a, quote, 22, { ...user, account: "other" }));
  assert.equal(after.observe(a, { tokens: 10, turns: 1 }, 22, user), true);
  assert.throws(() => after.observe(a, "not-started", 23, user));
  assert.equal(after.reserve(b, quote, 24, fresh).status, "reserved");
  assert.equal(after.reserve(grant("third"), { ceiling: { tokens: 0, turns: 1 } }, 24, user).blocked[0].metric, "turns");
});

test("F08 launch windows begin at the single-use claim, pending approvals never age out", t => {
  const db = setup(t).connect();
  const budget = openBudget(db, account, [
    { ...hard("launches", 1), windowMs: 50 }, hard("contextTokens", 32),
    { ...hard("requests", 2), windowMs: 100 },
  ]);
  const a = grant("a"), b = grant("b");
  const quote = { ceiling: { contextTokens: 32, requests: 2 } };
  assert.equal(budget.reserve(a, { ceiling: { contextTokens: 33, requests: 1 } }, 1, user).status, "denied");
  assert.equal(budget.reserve(a, quote, 1, user).status, "reserved");
  assert.equal(budget.reserve(b, quote, 100, user).status, "denied");
  assert.equal(budget.claim(a, 100, user), true);
  assert.equal(budget.observe(a, { contextTokens: 31, requests: 1 }, 110, user), true);
  assert.deepEqual(budget.reserve(b, quote, 149, user).blocked.map(row => row.metric), ["launches", "requests"]);
  assert.deepEqual(budget.reserve(b, quote, 150, user).blocked.map(row => row.metric), ["requests"]);
  assert.equal(budget.reserve(b, quote, 210, user).status, "reserved");
  assert.throws(() => budget.claim(b, 209, user), RangeError);
  assert.equal(budget.claim(b, 10_000, user), false);
  assert.equal(budget.observe(b, "not-started", 10_001, user), true);
  assert.equal(budget.observe(b, "not-started", 10_002, user), false);
  assert.equal(budget.read(10_002)[0].held, 0);
});

test("F08 estimates never become measured spend and an overrun stays visible after expiry", t => {
  const db = setup(t).connect();
  const rules = [{ ...hard("costMicros", 10), windowMs: 10 }, { metric: "durationMs", mode: "warn", limit: 0 }];
  const budget = openBudget(db, account, rules);
  const a = grant("first");
  assert.deepEqual(budget.reserve(a, price(5), 1, user).warnings, [{ metric: "durationMs", code: "unknown" }]);
  assert.equal(budget.claim(a, 2, user), true);
  budget.observe(a, { costMicros: 7 }, 5, user);
  assert.equal(budget.read(6)[0].charged, 7);
  assert.equal(budget.read(15)[0].charged, 0);
  assert.equal(budget.read(15)[0].breached, true);
  assert.equal(budget.reserve(grant("later"), price(1), 16, user).blocked[0].code, "breach");
});

test("F08 malformed limits and receipts cannot authorize an unmetered start", t => {
  const db = setup(t).connect();
  for (const rule of [hard("requests", -1), hard("tokens", 1.5), hard("unknown", 0),
    { ...hard("tokens", 1), windowMs: 0 }, { ...hard("contextTokens", 42), windowMs: 10 },
    { ...hard("tokens", 5), mode: "permit" }, { ...hard("tokens", 1), mode: "spend" }]) {
    assert.throws(() => openBudget(db, account, [rule]));
  }
  const budget = openBudget(db, account, [hard("requests", 1)]);
  const a = grant("one");
  for (const value of [-1, Infinity, "1", null, 0.1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => budget.reserve(a, { ceiling: { requests: value } }, 0, user));
  }
  assert.throws(() => budget.reserve(a, { ceiling: { request: 1 } }, 0, user));
  budget.reserve(a, { ceiling: { requests: 1 } }, 0, user);
  assert.throws(() => budget.observe(a, { requests: 1 }, 1, user));
  assert.throws(() => transaction(db, () => budget.claim(a, 1, user)));
  assert.equal(budget.claim(a, 1, user), true);
  assert.throws(() => budget.observe(a, { requests: -1 }, 2, user));
  assert.equal(budget.read(2)[0].held, 1);
});

test("F08 a refused reservation rolls back the entire resource group and its budget", t => {
  const db = setup(t).connect();
  const queue = openAllocator(db, "machines");
  const budget = openBudget(db, account, [hard("costMicros", 3)]);
  queue.configure(1, [{ id: "model", capacity: 2, used: 0 }]);
  queue.enqueue(request("A"));
  const cycle = { id: "one", budget: 1, leaseMs: 25 };
  const attempt = (amount, accept) => queue.step(cycle, 0, candidate => {
    const decision = budget.reserve(candidate, price(amount), 0, user);
    return decision.status === "reserved" && accept;
  });
  assert.equal(attempt(4, true).status, "refused");
  assert.equal(attempt(3, false).status, "refused");
  assert.throws(() => transaction(db, () => {
    assert.equal(attempt(3, true).status, "reserved");
    throw new Error("host rollback");
  }), /host rollback/);
  assert.equal(budget.read(0)[0].held, 0);
  assert.equal(queue.read().pools[0].used, 0);
  const result = attempt(3, true);
  assert.equal(result.status, "reserved");
  assert.equal(queue.step(cycle, 0).status, "replay");
  assert.equal(budget.read(0)[0].held, 3);
  assert.equal(budget.lookup(result.grant.id).phase, "reserved");
  assert.equal(queue.read().pools[0].used, 1);
});

test("F08 two domains compete for a final request and only one independent effect is recorded", async t => {
  const { connect, path, ledger } = setup(t);
  const db = connect();
  const rules = [hard("requests", 1)];
  const queue = openAllocator(db, "machines");
  const budget = openBudget(db, account, rules);
  queue.configure(1, [{ id: "model", capacity: 2, used: 0 }]);
  const scopes = ["A", "B"];
  for (const scope of scopes) queue.enqueue(request(scope));
  const children = scopes.map(() => fork(new URL("./budget-child.mjs", import.meta.url), [], { timeout: 10000 }));
  t.after(() => {
    for (const child of children) if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
  });
  const exits = children.map(child => once(child, "exit"));
  const pending = children.map((child, index) => Promise.race([
    once(child, "message").then(([held]) => held),
    exits[index].then(() => { throw new Error("Budget worker exited before the start barrier"); }),
  ]));
  for (const [i, child] of children.entries()) child.send({ path, ledger, rules, scope: scopes[i], identity: identity(scopes[i]) });
  assert.deepEqual(await Promise.all(pending), [0, 0]);
  for (const child of children) child.send("go");
  assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
  const events = readFileSync(ledger, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  assert.equal(events.length, 1);
  const [record] = queue.read().held;
  assert.equal(record.grant.id, events[0].grant);
  assert.equal(record.grant.request.scope, events[0].scope);
  assert.equal(budget.lookup(record.grant.id).phase, "settled");
  assert.deepEqual([budget.read(10)[0].charged, queue.read().pools[0].used], [1, 1]);
});

test("F08 a shared time warning permits work, then a host cap queues only the full pool", t => {
  const db = setup(t).connect();
  const queue = openAllocator(db, "workspace");
  const budget = openBudget(db, account, [{ mode: "warn", metric: "durationMs", limit: 20 }]);
  const root = { id: "root", capacity: 5, used: 5 };
  const child = { id: "child", capacity: 10, used: 9 };
  queue.configure(1, [{ ...root, capacity: null }, { ...child, capacity: null }]);
  const step = scope => queue.step({ id: scope, budget: 1, leaseMs: 10, requested: scope }, 0, permit => {
    const result = budget.reserve(permit, { estimate: { durationMs: 25 } }, 0, identity(scope));
    assert.deepEqual(result.warnings, [{ metric: "durationMs", code: "limit" }]);
    return result.status === "reserved";
  });
  for (const [scope, pool] of [["A", "root"], ["B", "root"], ["C", "child"], ["D", "child"]]) {
    queue.enqueue({ ...request(scope), needs: [{ pool, units: 1 }] });
  }
  const a = step("A");
  assert.equal(a.status, "reserved");
  assert.equal(queue.claim(a.grant, 0, identity("A")), true);
  assert.equal(budget.claim(a.grant, 0, identity("A")), true);
  assert.equal(budget.observe(a.grant, { durationMs: 25 }, 0, identity("A")), true);
  queue.configure(2, [root, child]);
  assert.equal(step("B").status, "idle");
  assert.equal(step("C").status, "reserved");
  assert.equal(step("D").status, "idle");
  assert.equal(budget.read(0)[0].charged, 25);
  assert.deepEqual(queue.read().pools.map(p => p.used), [6, 10]);
});
