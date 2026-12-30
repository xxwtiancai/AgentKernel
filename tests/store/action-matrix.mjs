import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { check, kinds, phases, supported } from "./action-matrix-check.mjs";
import { open } from "./action-matrix-host.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const root = process.argv[2];

async function receiver(path, kind, caps) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA synchronous=FULL;
    CREATE TABLE calls (packet TEXT NOT NULL) STRICT;
    CREATE TABLE effects (id TEXT NOT NULL, record TEXT NOT NULL) STRICT;
    CREATE TABLE prepared (id TEXT PRIMARY KEY, packet TEXT NOT NULL) STRICT;`);
  const row = db.prepare("SELECT record FROM effects WHERE id=?");
  const insert = db.prepare("INSERT INTO effects VALUES (?, ?)");
  const prepare = db.prepare("INSERT INTO prepared VALUES (?, ?)");
  const seed = db.prepare("SELECT packet FROM prepared WHERE id=?");
  const lookup = id => {
    const record = row.get(id);
    return record && JSON.parse(record.record);
  };
  let worker, closed;
  if (kind === "cancel") {
    worker = spawn(process.execPath, ["-e", 'process.stdin.resume(); process.stdout.write("ready")'],
      { stdio: ["pipe", "pipe", "inherit"], timeout: 30000 });
    closed = once(worker, "exit");
    const [bytes] = await once(worker.stdout, "data");
    assert.equal(bytes.toString(), "ready");
  }
  return {
    seed(effect) {
      prepare.run(effect.id, JSON.stringify(effect));
      if (effect.kind === "redeliver") {
        insert.run(effect.id, JSON.stringify({ id: effect.id, original: effect.id, kind: "redeliver",
          target: effect.target, body: effect.body.trim().toUpperCase() }));
      }
    },
    async accept(packet) {
      const { id, target, intent, generation } = packet;
      db.prepare("INSERT INTO calls VALUES (?)").run(JSON.stringify(packet));
      assert.equal(target, intent.target);
      const original = intent.kind === "inspect" ? intent.original : packet.original ?? id;
      const result = { id, original, target, kind: packet.kind, body: packet.body.trim().toUpperCase() };
      if (packet.kind === "notification") {
        assert.equal(intent.kind, "deliver");
        result.body = packet.body;
      } else if (kind === "cancel") {
        assert.equal(intent.kind, "cancel");
        assert.ok(worker.kill("SIGTERM"));
        assert.deepEqual(await closed, [null, "SIGTERM"]);
        Object.assign(result, { process: worker.pid, exit: worker.signalCode, body: "stopped" });
      } else if (kind === "inspect") {
        assert.equal(intent.kind, "inspect");
        assert.ok(caps.lookup);
        const work = JSON.parse(seed.get(original).packet);
        assert.equal(work.intent.kind, "start");
        assert.equal(work.target, target);
        result.body = work.body.trim().toUpperCase();
      } else if (kind === "redeliver") {
        assert.ok(caps.dedup && generation > 1);
        const first = JSON.parse(seed.get(id).packet);
        assert.deepEqual({ intent, body: packet.body }, { intent: first.intent, body: first.body });
      } else if (packet.kind === "replacement") {
        assert.equal(intent.kind, "start");
      } else {
        assert.equal(intent.kind, "resume");
        assert.deepEqual(intent.messageIds, ["reply"]);
      }
      const prior = caps.dedup && lookup(id);
      if (prior) assert.deepEqual(result, prior);
      else insert.run(id, JSON.stringify(result));
      return lookup(id);
    },
    evidence(id, mode) {
      assert.equal(mode, caps.lookup ? "lookup" : "operator");
      return lookup(id);
    },
    stale(id) {
      assert.ok(caps.lookup);
      return db.prepare("SELECT id FROM effects WHERE id=? AND rowid<=0 UNION ALL SELECT id FROM prepared WHERE id=? AND rowid<=0")
        .get(id, id);
    },
    count: () => db.prepare("SELECT COUNT(*) AS n FROM calls").get().n,
    async close() {
      if (worker && worker.exitCode === null && !worker.signalCode) worker.kill("SIGKILL");
      if (closed) await closed;
      db.close();
    },
  };
}

function prepare(test, service) {
  const h = open(test);
  try {
    h.submit();
    const [action] = h.tick("start").actions;
    const first = h.claim(action);
    const { attempt, grant } = first.intent;
    service.seed(h.packet(first, "start"));
    Object.assign(test.source, { id: first.id, attempt, grant });
    if (test.kind !== "inspect") h.receipt(first.id, "accepted");
    if (test.kind === "resume") {
      const question = { id: "check", kind: "question", to: "owner", body: "Proceed?" };
      const [ask] = h.apply("park", { kind: "park", attempt, grant,
        open: [question], waitFor: [{ kind: "question", id: question.id }] }, "worker").actions;
      service.seed(h.packet(h.claim(ask), "question"));
      h.receipt(ask.id, "accepted");
      h.apply("reply", { kind: "post", mail: { kind: "answer", task: "T", attempt,
        id: "reply", replyTo: question.id, from: "owner", to: "worker", body: "yes" } }, "owner");
    }
    if (test.kind === "redeliver") {
      const [notice] = h.apply("send", { kind: "post", mail: {
        id: "message", from: "owner", to: "worker", kind: "note", body: " patch ",
      } }, "owner").actions;
      const first = h.claim(notice);
      service.seed(h.packet(first, "redeliver"));
      test.source.id = first.id;
      h.receipt(first.id, "unknown");
      assert.deepEqual(h.apply("expired", { kind: "redeliver", action: first.id, validUntilMs: 10 }).actions, []);
    }
    return h.graph();
  } finally { h.close(); }
}

async function interrupt(test, service) {
  const child = fork(new URL("./action-matrix-host.mjs", import.meta.url), [], {
    silent: true, execArgv: [], timeout: 15000,
  });
  const exited = once(child, "close");
  let hit, failure, stderr = "";
  child.stderr.on("data", chunk => { stderr += chunk; });
  child.on("message", async ({ point, operation, id, effect }) => {
    try {
      const ack = effect ? await service.accept(effect) : { id };
      if (point === test.point) {
        hit = { pid: child.pid, point, operation, id };
        if (point !== "control") {
          assert.ok(child.kill("SIGKILL"));
          return;
        }
      }
      child.send(ack);
    } catch (error) {
      failure = error;
      child.kill("SIGKILL");
    }
  });
  child.send(test);
  const [code, signal] = await exited;
  if (failure) throw failure;
  assert.ok(hit, stderr);
  assert.equal(signal, test.point === "control" ? null : "SIGKILL", stderr);
  return { ...hit, exited: code, signal };
}

function freeze(h, action, result, service) {
  const restored = h.store.recover(h.facts);
  const pending = h.current(action.id);
  assert.equal(pending.state, action.intent.kind === "inspect" ? "inflight" : "unknown");
  const unresolved = h.store.unresolved(h.facts);
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].action, action.intent.kind === "inspect" ? action.intent.original : action.id);
  assert.equal(unresolved[0].next, "reconcile");
  assert.equal(h.store.claim(action.id, h.facts), undefined);
  assert.deepEqual(h.store.recover(h.facts), restored);
  const query = restored.graph.pending.find(a => a.intent.kind === "inspect" &&
    a.intent.original === unresolved[0].action);
  if (h.facts.targets[action.intent.target].caps.lookup) {
    assert.ok(query);
    if (query.state === "ready") h.claim(query);
    assert.equal(h.store.claim(query.id, h.facts), undefined);
    assert.equal(service.stale(query.intent.original), undefined);
  } else assert.equal(query, undefined);
  // A stale empty observation is never submitted as conclusive rejection.
  const redelivery = h.apply("expired-observation", {
    kind: "redeliver", action: unresolved[0].action, validUntilMs: h.facts.nowMs,
  });
  assert.deepEqual(redelivery.actions, []);
  assert.deepEqual(h.tick("frozen").actions, []);
  assert.equal(h.store.unresolved(h.facts).length, 1);
  Object.assign(result, { frozen: true, reclaim: false, unresolved: unresolved.length });
}

async function retryUnsent(h, action, service, kind) {
  // The old process died at a barrier before its first send. An empty lookup
  // by itself is never used to issue a new effect.
  if (kind === "resume") {
    const endpoint = h.facts.targets.worker;
    h.facts.targets.worker = { ...endpoint, caps: { ...endpoint.caps, routes: [] } };
    assert.equal(h.receipt(action.id, "rejected").outcome, "applied");
    assert.equal(h.graph().tasks[0].status, "failed");
    assert.equal(h.apply("permit-new-attempt", { kind: "retry", task: "T", epoch: 0 }, "owner").outcome, "applied");
    h.facts.targets.worker = endpoint;
    const [next] = h.tick("new-attempt").actions;
    assert.equal(next.intent.kind, "start");
    assert.notEqual(next.intent.attempt, action.intent.attempt);
    const permit = h.claim(next);
    return h.settle(permit, await service.accept(h.packet(permit, "replacement")));
  }
  if (kind === "redeliver") {
    const [next] = h.apply("retry-current", { kind: "redeliver", action: action.id, validUntilMs: 100 }).actions;
    assert.equal(next.id, action.id);
    const permit = h.claim(next);
    return h.settle(permit, await service.accept(h.packet(permit)));
  }
  const role = kind === "cancel" ? "operator-stop" : "operator-lookup";
  const packet = { ...h.packet(action, role), id: "operator/" + action.id, original: action.id };
  const proof = await service.accept(packet);
  return h.settle(action, proof);
}

async function recover(test, hit, service, baseline) {
  const { kind, point, caps, source } = test;
  const h = open(test);
  try {
    const first = h.graph();
    const interrupted = h.current(hit.id);
    const before = { calls: service.count(),
      state: point === "before-commit" ? null : interrupted?.state ?? null,
      committed: ["succeeded", "cancelled"].includes(first.tasks[0].status) };
    const result = { before, hit };
    if (point === "before-commit") assert.deepEqual(first, baseline);
    const role = point === "after-result-commit" || point === "notified" ? "notification" : kind;
    let action = point === "before-commit" ? h.trigger().actions[0] : interrupted;
    if (point !== "control") {
      assert.equal(hit.id, action.id);
      assert.equal(action.intent.kind, role === "notification" || role === "redeliver" ? "deliver" : role);
    }
    assert.equal(h.trigger().outcome, "duplicate");
    if (kind === "redeliver") {
      result.firstAccepted = source.id;
      assert.equal(source.id, hit.operation);
      assert.equal(h.apply("operation", { kind: "redeliver", action: source.id, validUntilMs: 101 }).outcome, "conflict");
    }
    if (before.state === "inflight") freeze(h, action, result, service);
    if (point === "after-claim") {
      action = await retryUnsent(h, action, service, kind);
    } else if (point !== "control" && role !== "notification") {
      let proof;
      if (!before.calls) {
        proof = await service.accept(h.packet(h.claim(action)));
      } else {
        const method = caps.lookup ? "lookup" : "operator";
        proof = service.evidence(action.id, method);
        result.resolution = method;
      }
      assert.ok(proof);
      action = h.settle(action, proof);
    }
    if (point !== "control") {
      assert.equal(action.intent.kind, "deliver");
      assert.equal(action.intent.target, "owner");
      if (point !== "notified") {
        const proof = await service.accept(h.packet(h.claim(action), "notification"));
        assert.equal(proof.id, action.id);
      } else {
        const method = caps.lookup ? "lookup" : "operator";
        assert.equal(service.evidence(action.id, method).target, "owner");
        result.resolution = method;
      }
      h.done(action);
    }
    const final = h.store.recover(h.facts).graph;
    assert.deepEqual(h.tick("final").actions, []);
    const notices = final.mail.filter(m => m.to === "owner" && (m.kind === "result" || m.id === "exit") &&
      m.delivery !== "suppressed");
    assert.equal(notices.length, 1);
    result.final = { pending: final.pending.length, held: final.attempts.filter(a => a.grant).length,
      status: final.tasks[0].status, result: final.tasks[0].result ?? null, notification: notices[0].delivery };
    return result;
  } finally { h.close(); }
}

function readReceiver(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const calls = db.prepare("SELECT packet FROM calls ORDER BY rowid").all().map(row => JSON.parse(row.packet));
    const effects = db.prepare("SELECT record FROM effects ORDER BY rowid").all().map(row => JSON.parse(row.record));
    return { calls, effects };
  } finally { db.close(); }
}

async function run(kind, caps, point, repeat) {
  const scope = [kind, Number(caps.lookup), Number(caps.dedup), repeat].join("-");
  const dir = join(root, "databases", scope, point);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "host.db");
  const external = join(dir, "receiver.db");
  const test = { file, scope, kind, point, caps, source: {} };
  const row = { scope, kind, point, caps, repeat };
  const start = performance.now();
  const service = await receiver(external, kind, caps);
  try {
    const baseline = prepare(test, service);
    if (kind === "redeliver") row.firstAccepted = test.source.id;
    if (point === "refused") {
      const h = open(test);
      try {
        row.admitted = h.trigger().actions.length !== 0;
        assert.equal(h.store.claim(test.source.id, h.facts), undefined);
        const pending = h.store.unresolved(h.facts);
        row.before = { state: h.current(test.source.id).state, pending: pending.length };
        assert.deepEqual(h.tick("no-retry").actions, []);
      } finally { h.close(); }
    } else {
      const hit = await interrupt(test, service);
      writeFileSync(join(dir, "barrier.json"), JSON.stringify(hit) + "\n", { flush: true });
      Object.assign(row, await recover(test, hit, service, baseline));
    }
  } finally { await service.close(); }
  Object.assign(row, readReceiver(external));
  if (kind === "redeliver" && point !== "refused") {
    row.businessWrites = row.effects.filter(e => e.id === test.source.id).length;
    row.expiredRefused = row.calls[0].expiryBlocked;
    row.staleRefused = row.calls[0].lateBlocked;
  }
  row.elapsedMs = Math.round(performance.now() - start);
  appendFileSync(join(root, "matrix.jsonl"), JSON.stringify(row) + "\n", { flush: true });
  check(row);
}

let failed = 0;
for (const kind of kinds) for (const lookup of [false, true]) for (const dedup of [false, true]) {
  const caps = { lookup, dedup };
  for (let repeat = 1; repeat <= 3; repeat++) {
    for (const point of supported(kind, caps) ? phases : ["refused"]) {
      try { await run(kind, caps, point, repeat); }
      catch (error) {
        failed++;
        console.error({ kind, caps, point, repeat }, error);
      }
    }
  }
}
assert.equal(failed, 0);
