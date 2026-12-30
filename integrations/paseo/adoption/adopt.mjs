import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { assessReport, canonical, createDomain, decide, decidePart } from "agentkernel-scheduler/v2";
import { openStore, transaction } from "agentkernel-scheduler/sqlite";
import { openReports } from "../managed/review/server/reports.mjs";
import { nativeId } from "../managed/review/server/receipts/bridge.mjs";
import { openChannel, reviewFacts } from "../managed/review/server/review/channel.mjs";

export const hash = value => createHash("sha256").update(value).digest("hex");
const host = "@host";
function check(ok, code = "review_denied") {
  if (!ok) throw Object.assign(new Error("Review unavailable"), { code });
}
function writable(account) {
  return Boolean(account?.service === false && typeof account.id === "string" && account.id.trim() &&
    account.id !== host && account.permissions?.includes("workspace.write") &&
    account.permissions.includes("workspace.read"));
}
function principal(account) {
  check(writable(account));
  return account.id;
}

export function openAdoption(directory, scope, agent, instance) {
  for (const field of [scope, agent, instance]) check(typeof field === "string" && field.trim());
  const db = new DatabaseSync(join(directory, "operations.sqlite"));
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS local_review_policy(
      scope TEXT PRIMARY KEY, agent TEXT NOT NULL, instance TEXT NOT NULL,
      generation INTEGER NOT NULL, mode TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS local_review_jobs(
      scope TEXT NOT NULL, task TEXT NOT NULL, question TEXT UNIQUE NOT NULL, message TEXT UNIQUE,
      phase TEXT NOT NULL, item TEXT NOT NULL, PRIMARY KEY(scope,task)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS local_review_delivery(
      scope TEXT PRIMARY KEY, generation INTEGER NOT NULL, mode TEXT NOT NULL, position INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS local_review_questions(
      scope TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL, recipient TEXT NOT NULL,
      notice TEXT NOT NULL, acked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(scope,id), UNIQUE(scope,position)
    ) STRICT;`);
  const policy = db.prepare("SELECT * FROM local_review_policy WHERE scope=?");
  const current = () => {
    const binding = policy.get(scope);
    check(binding?.agent === agent && binding.instance === instance);
    return binding;
  };
  if (!policy.get(scope)) db.prepare("INSERT OR IGNORE INTO local_review_policy VALUES (?,?,?,0,'native')")
    .run(scope, agent, instance);
  current();
  const route = db.prepare("SELECT generation,mode,position FROM local_review_delivery WHERE scope=?");
  if (!route.get(scope)) db.prepare("INSERT OR IGNORE INTO local_review_delivery VALUES (?,0,'native',0)").run(scope);
  const facts = actor => reviewFacts(actor, agent, instance);
  const state = openStore(db, scope);
  const reports = openReports(db, scope);
  const find = db.prepare("SELECT item FROM local_review_jobs WHERE scope=? AND task=?");
  const byMessage = db.prepare("SELECT item FROM local_review_jobs WHERE scope=? AND message=?");
  const save = db.prepare(`INSERT INTO local_review_jobs VALUES(?,?,?,?,?,?) ON CONFLICT(scope,task)
    DO UPDATE SET phase=excluded.phase, message=excluded.message, item=excluded.item`);
  function write(item) {
    save.run(scope, item.task, item.question, item.message ?? null, item.phase, canonical(item));
    return item;
  }
  function read(row) {
    check(row);
    return JSON.parse(row.item);
  }
  function owned(account, task) {
    const item = read(find.get(scope, task));
    check(item.owner === principal(account));
    return item;
  }
  function live(item) {
    const binding = current();
    check(binding.generation === item.generation && binding.mode === item.mode, "stale");
  }
  function claimed(ticket, phase) {
    const item = read(byMessage.get(scope, ticket.message));
    live(item);
    check(item.claimId && item.claimId === ticket.claimId && item.generation === ticket.generation &&
      item.task === ticket.task && item.owner === ticket.owner && item.artifact === ticket.artifact &&
      item.phase === phase, "stale");
    return item;
  }
  function bind(item) {
    return {
      scope, operation: item.message, generation: item.generation, version: item.artifact,
      attempt: hash(canonical([item.task, hash(item.attempt), item.call])),
      grant: hash(canonical([hash(item.grant), item.claimId])),
      instance: hash(canonical([agent, instance])),
    };
  }
  function authority(account, item) {
    const authorized = writable(account) && (!item || account.id === item.owner);
    if (!authorized || item?.mode !== "managed" || !item.call ||
        !["executing", "captured", "settled"].includes(item.phase)) return { authorized, current: null };
    const domain = state.read();
    const task = domain.graph.tasks.find(t => t.id === item.task);
    if (!task) return { authorized, current: null };
    if (task.owner !== account.id) return { authorized: false, current: null };
    const turn = domain.graph.attempts.find(t => t.id === task.current);
    const target = domain.instances.find(i => i.attempt === task.current && i.grant === turn?.turnGrant);
    if (!turn || !target || turn.stopRequested) return { authorized, current: null };
    const expected = bind({ ...item, attempt: turn.id, grant: turn.turnGrant });
    expected.instance = hash(canonical([task.target, target.instance]));
    return { authorized, current: expected,
      ...(item.reportBinding && { prior: { binding: item.reportBinding, result: JSON.parse(item.output) } }) };
  }
  const event = (actor, id, fact) => ({ actor, schema: 2, scope, id, fact });
  const apply = (actor, id, fact) => state.apply(event(actor, id, fact), facts(actor));
  const changes = item => [
    event(item.owner, "submit-" + item.task,
      { kind: "submit", task: item.task, lane: item.task, to: agent, input: item.body, after: [] }),
    event(item.owner, "ask-" + item.task,
      { kind: "gate", task: item.task, epoch: 0, id: item.question, to: item.reviewer }),
  ];
  function project(item) {
    let view = createDomain(scope);
    const commands = changes(item);
    if (item.answer !== undefined) commands.push(event(item.reviewer, "resolve-" + item.task,
      { kind: "resolve", id: item.question, body: item.answer }));
    for (const command of commands) view = decide(view, command, facts(command.actor)).next;
    const result = decide(view, event(host, "inspect-" + item.task, { kind: "tick" }), facts(host));
    return result.actions.some(a => a.intent.kind === "start" && a.intent.task === item.task) ? "ready" : "waiting";
  }
  const nextQuestion = db.prepare(`SELECT notice FROM local_review_questions WHERE scope=? AND recipient=?
    AND acked=0 ORDER BY position LIMIT 1`);
  function eventItems(account, peer, frame) {
    check(frame && frame.start !== frame.waiting && ["idle", "held"].includes(frame.peerState));
    const waiting = owned(account, frame.waiting);
    const start = owned(account, frame.start);
    live(waiting);
    live(start);
    check(waiting.reviewer === principal(peer) && waiting.phase === "waiting");
    if (waiting.mode === "managed") {
      const gate = state.read().gates.find(g => g.id === waiting.question && g.task === waiting.task);
      check(gate && gate.answer === undefined && gate.to === waiting.reviewer);
    } else check(waiting.answer === undefined);
    return { waiting, start };
  }
  function questionRoute(item, peerState) {
    const action = decidePart({
      kind: "delivery",
      message: { kind: "note", id: item.question, from: item.owner, to: item.reviewer,
        body: item.artifact, delivery: "pending" },
      target: { state: peerState, caps: { routes: ["queue"], lookup: true, dedup: true, cancel: false } },
    });
    return action.kind === "deliver" ? action.route : "waiting";
  }
  function deliver(waiting, peerState) {
    const { mode, position } = route.get(scope);
    const candidate = mode === "native" ? undefined : questionRoute(waiting, peerState);
    if (mode === "managed" ? candidate !== "queue" : peerState !== "idle") return;
    const { task, question, reviewer, artifact } = waiting;
    const id = hash(canonical([scope, "question", question]));
    const notice = canonical({ id, task, question, artifact });
    const prior = db.prepare("SELECT notice FROM local_review_questions WHERE scope=? AND id=?").get(scope, id);
    if (prior) return check(prior.notice === notice);
    db.prepare("INSERT INTO local_review_questions VALUES (?,?,?,?,?,0)")
      .run(scope, id, position + 1, reviewer, notice);
    db.prepare("UPDATE local_review_delivery SET position=position+1 WHERE scope=?").run(scope);
  }
  function issue(account, task, bytes, pair) {
    const ticket = transaction(db, () => {
      const item = owned(account, task);
      live(item);
      check(item.artifact === hash(bytes) && ["ready", "waiting"].includes(item.phase));
      if (pair) deliver(eventItems(account, pair.peer, pair.frame).waiting, pair.frame.peerState);
      if (item.phase === "ready") return item;
      if (item.mode === "managed") {
        const binding = state.read();
        const gate = binding.gates.find(g => g.id === item.question && g.task === task && g.to === item.reviewer);
        if (!gate?.answer) return null;
        apply(host, "assign-" + task, { kind: "tick" });
        const start = state.read().graph.pending.find(a => a.intent.kind === "start" && a.intent.task === task);
        check(start?.state === "ready");
        item.action = start.id;
        item.attempt = start.intent.attempt;
        item.grant = start.intent.grant;
        item.message = nativeId(start.id);
      } else {
        if (!item.answer) return null;
        item.message = "l1-" + hash(canonical([task, item.generation]));
      }
      item.phase = "ready";
      return write(item);
    });
    if (!ticket) return null;
    if (ticket.mode === "managed") {
      const channel = openChannel(directory, scope);
      try {
        check(channel.prepare(ticket.action, ticket.owner, bytes).messageId === ticket.message);
      } finally { channel.close(); }
    }
    const path = join(directory, ticket.message);
    try { writeFileSync(path, bytes, { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    check(hash(readFileSync(path)) === ticket.artifact);
    if (ticket.mode === "shadow") return { ...ticket, preview: project(ticket) };
    return ticket;
  }
  return {
    close() { state.close(); db.close(); },
    policy: current,
    deliveryState: () => route.get(scope),
    switchDelivery(expected, mode) {
      return transaction(db, () => {
        check(["native", "managed", "shadow"].includes(mode));
        check(route.get(scope).generation === expected, "stale");
        check(!db.prepare("SELECT 1 FROM local_review_questions WHERE scope=? AND acked=0").get(scope), "drain_required");
        db.prepare("UPDATE local_review_delivery SET generation=generation+1,mode=? WHERE scope=?").run(mode, scope);
        return route.get(scope);
      });
    },
    preview(account, peer, frame) {
      const { waiting, start } = eventItems(account, peer, frame);
      const ready = start.mode === "managed"
        ? state.read().graph.tasks.find(t => t.id === start.task)?.status
        : project(start);
      return { start: ready, question: questionRoute(waiting, frame.peerState) };
    },
    step(account, peer, frame, bytes) {
      const signal = Object.freeze({ waiting: frame.waiting, start: frame.start, peerState: frame.peerState });
      return issue(account, signal.start, bytes, { peer, frame: signal });
    },
    question(account) {
      const pending = nextQuestion.get(scope, principal(account));
      return pending ? JSON.parse(pending.notice) : null;
    },
    ackQuestion(account, id) {
      return transaction(db, () => {
        const actor = principal(account);
        const row = db.prepare("SELECT acked FROM local_review_questions WHERE scope=? AND id=? AND recipient=?")
          .get(scope, id, actor);
        check(row);
        if (row.acked) return "duplicate";
        db.prepare("UPDATE local_review_questions SET acked=1 WHERE scope=? AND id=?").run(scope, id);
        return "applied";
      });
    },
    switchMode(expected, mode) {
      return transaction(db, () => {
        const previous = current();
        check(["native", "managed", "shadow"].includes(mode));
        check(previous.generation === expected, "stale");
        check(!db.prepare(`SELECT 1 FROM local_review_jobs WHERE scope=?
          AND phase NOT IN ('refused','captured','settled')`).get(scope), "drain_required");
        db.prepare("UPDATE local_review_policy SET generation=generation+1,mode=? WHERE scope=?").run(mode, scope);
        return current();
      });
    },
    submit(account, reviewer, key, bytes) {
      const owner = principal(account);
      const peer = principal(reviewer);
      check(owner !== peer && typeof key === "string" && key.trim() && bytes instanceof Uint8Array);
      const task = hash(canonical([scope, owner, key]));
      const artifact = hash(bytes);
      return transaction(db, () => {
        const prior = find.get(scope, task);
        if (prior) {
          const item = read(prior);
          check(item.artifact === artifact && item.reviewer === peer);
          return item;
        }
        const { generation, mode } = current();
        const question = hash(canonical([task, "review", artifact]));
        const item = { task, artifact, owner, reviewer: peer, question, mode, generation, phase: "waiting",
          body: "Report duplicate lines for the assigned document." };
        if (mode === "managed") for (const cmd of changes(item)) {
          check(state.apply(cmd, facts(cmd.actor)).outcome === "applied");
        }
        return write(item);
      });
    },
    compare(account, task) {
      const item = owned(account, task);
      live(item);
      check(item.mode === "shadow");
      return project(item);
    },
    answer(account, question, body) {
      return transaction(db, () => {
        const item = read(db.prepare("SELECT item FROM local_review_jobs WHERE scope=? AND question=?")
          .get(scope, question));
        check(principal(account) === item.reviewer && item.mode !== "managed" && typeof body === "string" && body.trim());
        if (item.answer !== undefined) return item.answer === body ? "duplicate" : "conflict";
        live(item);
        item.answer = body;
        write(item);
        return "applied";
      });
    },
    prepare(account, task, bytes) {
      return issue(account, task, bytes);
    },
    claim(message, account, body) {
      return transaction(db, () => {
        const item = read(byMessage.get(scope, message));
        live(item);
        check(item.phase === "ready" && item.owner === principal(account) && item.body === body);
        check(hash(readFileSync(join(directory, item.message))) === item.artifact);
        check((item.mode === "managed") === message.startsWith("ak2-"));
        return write({ ...item, phase: "claiming", claimId: randomUUID() });
      });
    },
    revokeClaim(admin, ticket) {
      check(admin?.service === false && admin.id && admin.permissions?.includes("daemon.manage"));
      transaction(db, () => {
        const { claimId, ...item } = claimed(ticket, "claiming");
        write({ ...item, phase: "ready", revoked: { claimId, by: admin.id } });
      });
    },
    admit(ticket, permit) {
      transaction(db, () => write({ ...claimed(ticket, "claiming"), phase: "admitting" }));
      const accepted = permit();
      check(typeof accepted === "boolean", "admission_unknown");
      return transaction(db, () => {
        const item = claimed(ticket, "admitting");
        if (accepted) {
          write({ ...item, phase: "admitted" });
          return true;
        }
        if (item.mode === "managed") {
          const pending = state.read().graph.pending.find(action => action.id === item.action);
          if (pending?.state === "ready") {
            check(pending.intent.grant === item.grant && pending.intent.attempt === item.attempt);
            check(apply(item.owner, "unstarted-" + item.claimId,
              { kind: "stop", task: item.task, epoch: 0 }).outcome === "applied");
          }
          const graph = state.read().graph;
          const task = graph.tasks.find(t => t.id === item.task);
          const turn = graph.attempts.find(t => t.id === item.attempt);
          check(task?.current === item.attempt && turn?.phase === "ended" && !turn.grant &&
            (task.status === "cancelled" || task.status === "failed" && task.result === "dispatch_rejected"),
            "admission_unknown");
        }
        const refusal = { claimId: item.claimId, generation: item.generation, message: item.message, reason: "not-admitted" };
        write({ ...item, phase: "refused", refusal });
        return false;
      });
    },
    beginWrite(ticket, call) {
      check(typeof call === "string" && call.trim());
      return transaction(db, () => {
        const item = claimed(ticket, "admitted");
        const issued = write({ ...item, phase: "executing", call });
        if (issued.mode === "managed") return bind(issued);
      });
    },
    capture(ticket, result, account) {
      return transaction(db, () => {
        const row = byMessage.get(scope, ticket.message);
        const item = row && read(row);
        if (!item || item.mode === "managed" || ticket.mode === "managed") {
          const decision = assessReport({ binding: result?.binding, result: result?.summary }, authority(account, item));
          if (["denied", "stale", "unknown"].includes(decision)) return decision;
          if (result.message !== item.message || result.artifact !== item.artifact || result.call !== item.call ||
              result.claimId !== item.claimId || ticket.claimId !== item.claimId || ticket.owner !== item.owner ||
              ticket.generation !== item.generation || ticket.task !== item.task || ticket.artifact !== item.artifact ||
              ticket.attempt !== item.attempt || ticket.grant !== item.grant) return "stale";
          if (decision !== "apply") return decision;
          if (item.phase !== "executing") return "unknown";
          live(item);
          item.reportBinding = result.binding;
        } else {
          claimed(ticket, "executing");
          check(result.message === item.message && result.artifact === item.artifact &&
            result.claimId === item.claimId && item.call === result.call);
        }
        const { message } = item;
        const output = canonical(result.summary);
        if (item.mode === "managed") {
          const caller = { account: item.owner, agent, instance, epoch: 1, callId: result.call };
          const hostFacts = facts(host);
          reports.accept({ ...caller, messageId: message, artifact: readFileSync(join(directory, message)) }, hostFacts);
          check(apply(host, "accept-" + item.task,
            { kind: "receipt", action: item.action, evidence: "accepted" }).outcome === "applied");
          const report = { attempt: item.attempt, grant: item.grant, outcome: "succeeded", result: output };
          db.prepare("INSERT INTO review_inbox VALUES(?,?,?,?)")
            .run(scope, message, item.owner, canonical({ caller, report }));
          check(reports.preview({ ...caller, artifact: readFileSync(join(directory, message)) }, report,
            facts(agent)).outcome === "applied");
        }
        write({ ...item, phase: "captured", call: result.call, output });
        return "apply";
      });
    },
    assessAck(account, ticket, notice) {
      const row = find.get(scope, ticket.task);
      const item = row && read(row);
      const auth = authority(account, item);
      const report = { binding: ticket.binding, result: notice?.body };
      if (!auth.authorized || !auth.current || !auth.prior || item.phase !== "settled") {
        return assessReport(report, { authorized: auth.authorized, current: null });
      }
      const mail = state.read().graph.mail.find(m => m.kind === "result" && m.task === item.task &&
        m.attempt === item.attempt && m.to === account.id);
      if (!mail) return "unknown";
      if (notice.task !== mail.task || nativeId(mail.id) !== notice.id) return "stale";
      const accepted = assessReport(report, { ...auth,
        prior: { binding: auth.prior.binding, result: item.output } });
      if (accepted !== "duplicate") return accepted;
      if (notice.body !== mail.body) return "conflict";
      const claimed = state.read().graph.pending.some(a => a.intent.kind === "deliver" && a.intent.message === mail.id &&
        a.intent.target === account.id && a.state === "inflight");
      const receipt = { binding: { ...report.binding, operation: notice.id }, result: notice.body };
      const expected = { binding: { ...auth.current, operation: nativeId(mail.id) }, result: mail.body };
      return assessReport(receipt, { authorized: true, current: claimed || mail.delivery === "accepted" ? expected.binding : null,
        ...(mail.delivery === "accepted" && { prior: expected }) });
    },
    inspect: owned,
    next(account) {
      const owner = principal(account);
      return transaction(db, () => {
        const pending = db.prepare("SELECT item FROM local_review_jobs WHERE scope=? AND phase='settled' ORDER BY rowid")
          .all(scope).map(row => read(row)).find(item => item.mode !== "managed" && item.owner === owner && !item.acked);
        if (!pending) return null;
        if (!pending.notification) write(Object.assign(pending, { notification: hash(canonical([scope, pending.message])) }));
        return { id: pending.notification, task: pending.task, body: pending.output };
      });
    },
    ack(account, task, notification) {
      return transaction(db, () => {
        const item = owned(account, task);
        check(item.mode !== "managed" && item.notification && item.notification === notification);
        if (item.acked) return "duplicate";
        write({ ...item, acked: true });
        return "applied";
      });
    },
    collect(account, task) {
      return transaction(db, () => {
        const item = owned(account, task);
        check(item.phase === "captured" || item.phase === "settled");
        if (item.phase === "settled") return "duplicate";
        if (item.mode === "managed") {
          const graph = state.read().graph;
          const result = graph.tasks.find(t => t.id === task);
          check(result?.status === "succeeded" && result.result === item.output);
          const mail = graph.mail.find(m => m.task === task && m.kind === "result" &&
            m.attempt === item.attempt && m.to === item.owner);
          check(mail && mail.body === item.output);
          item.notification = nativeId(mail.id);
          check(apply(host, "release-" + task, { kind: "release", grant: item.grant }).outcome === "applied");
        }
        write({ ...item, phase: "settled" });
        return "applied";
      });
    },
  };
}
