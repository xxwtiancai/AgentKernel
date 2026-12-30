/** @import {Action, Attempt, Context, Decision, Event, Fact, Id, Mail, Outgoing, Snapshot, Task} from "../agentkernel/coordination.js" */
import { choose, deliveryRoute, get, id, refresh, target, terminal, text, uniqueIds } from "./graph.js";

/** @param {Id} scope @returns {Snapshot} */
export function initialSnapshot(scope) {
  id(scope, "scope");
  return { schema: 1, scope, revision: 0, tasks: [], attempts: [], mail: [], pending: [] };
}

/** @template { {id: Id} } T @param {readonly T[]} rows */
function index(rows) {
  // Only the records themselves are edited. Nested values are replaced, never mutated.
  const map = new Map();
  for (const row of rows) {
    id(row.id);
    if (map.has(row.id)) throw new Error("Duplicate id in snapshot");
    map.set(row.id, { ...row });
  }
  return /** @type {Map<Id, T>} */ (map);
}

/** @param {Action["intent"]} intent */
function startsTurn(intent) {
  return intent.kind === "start" || intent.kind === "resume";
}

/**
 * A transaction-local projection. No timers, I/O or process-local state.
 * The host authenticates the actor, deduplicates events and commits next
 * only if the entire scope still has expectedRevision.
 */
class Transition {
  /** @type {Decision["reasons"][number][]} */
  reasons = [];
  /** @type {Map<Id, Mail>} */
  answers = new Map();
  /** @type {Action[]} */
  actions = [];
  sequence = 0;

  /** @param {Snapshot} state @param {Event} event @param {Context} context @param {boolean} managed */
  constructor(state, event, context, managed) {
    this.managed = managed;
    this.event = event;
    this.context = context;
    this.tasks = index(state.tasks);
    this.attempts = index(state.attempts);
    this.mail = index(state.mail);
    this.pending = index(state.pending);
    this.lastLane = state.lastLane;
    this.laneOrder = state.laneOrder;
    this.hostGrants = state.hostGrants;
    for (const message of this.mail.values()) {
      if (message.kind === "answer") this.answers.set(message.replyTo, message);
    }
  }

  /** @param {string} type */
  key(type) {
    const { scope, actor, id } = this.event;
    return JSON.stringify([scope, actor, id, type, ++this.sequence]);
  }

  /** @param {Id} subject @param {string} code */
  reason(subject, code) {
    this.reasons.push({ subject, code });
  }

  /** @param {Action["intent"]} intent @param {Task} [task] */
  enqueue(intent, task) {
    const guard = task && { task: task.id, epoch: task.epoch, ...(task.current && { attempt: task.current }) };
    const action = /** @type {Action} */ ({
      id: this.key("action"), state: "ready", intent, ...(guard && { guard }),
    });
    if (this.managed && intent.kind === "deliver") action.sendGeneration = 1;
    if (this.pending.has(action.id)) throw new Error("Action id collision");
    this.pending.set(action.id, action);
    this.actions.push(action);
  }

  /** @param {Id} action */
  remove(action) {
    this.pending.delete(action);
    for (const a of this.pending.values()) {
      if (a.intent.kind === "inspect" && a.intent.original === action) this.pending.delete(a.id);
    }
  }

  /** @param {readonly Id[]} ids @param {Id} recipient */
  consumed(ids, recipient) {
    for (const mid of ids) {
      const m = get(this.mail, mid);
      if (m.delivery !== "suppressed" && m.to === recipient) m.delivery = "accepted";
    }
  }

  // A worker may supply execution evidence before a transport ACK arrives.
  /** @param {Id} attempt */
  clearStart(attempt) {
    for (const a of this.pending.values()) {
      if (a.guard?.attempt !== attempt) continue;
      if (a.intent.kind === "start" || a.intent.kind === "resume") {
        this.consumed(a.intent.messageIds, a.intent.target);
        this.remove(a.id);
      }
    }
  }

  /** @param {Omit<Task, "waitsFor" | "status" | "epoch">} fields */
  register(fields) {
    id(fields.id, "task");
    id(fields.lane, "lane");
    id(fields.target, "target");
    text(fields.input);
    uniqueIds(fields.after);
    if (this.tasks.has(fields.id)) throw new Error("Duplicate task id");
    this.tasks.set(fields.id, {
      ...fields, after: [...fields.after], epoch: 0, status: "ready", waitsFor: [],
    });
  }

  /** @param {Mail} m */
  saveMail(m) {
    id(m.id, "message");
    id(m.to, "recipient");
    text(m.body);
    if (this.mail.has(m.id)) throw new Error("Duplicate message id");
    this.mail.set(m.id, m);
  }

  /** @param {Outgoing} m */
  post(m) {
    if (m.from !== this.event.actor) throw new Error("Sender mismatch");
    if (m.kind === "note") {
      this.saveMail({ id: m.id, from: m.from, to: m.to, kind: "note", body: m.body, delivery: "pending" });
      return;
    }
    if (m.kind !== "question" && m.kind !== "answer") throw new Error("Invalid outgoing kind");
    const task = get(this.tasks, m.task);
    id(m.attempt, "attempt");
    if (task.current !== m.attempt || terminal(task) || get(this.attempts, m.attempt).stopRequested) {
      this.reason(task.id, "stale");
      return;
    }
    if (m.kind === "answer") {
      this.answer(m);
    } else {
      if (task.target !== m.from) throw new Error("Only the executing worker can ask");
      if (m.followOwner && m.to !== task.owner) throw new Error("Owner mismatch");
      this.saveMail({ ...m, delivery: "pending" });
    }
  }

  /** @param {Extract<Outgoing, {kind: "answer"}>} m */
  answer(m) {
    const q = get(this.mail, m.replyTo);
    if (q.kind !== "question" || q.task !== m.task || q.attempt !== m.attempt ||
        q.to !== m.from || q.from !== m.to) throw new Error("Answer does not match the question");
    const previous = this.answers.get(q.id);
    if (previous) {
      if (previous.body !== m.body) throw new Error("Conflicting answer");
      return;
    }
    const answer = /** @type {Mail} */ ({ ...m, delivery: "pending" });
    this.saveMail(answer);
    this.answers.set(q.id, answer);
    q.delivery = "accepted";
    for (const a of this.pending.values()) {
      if (a.intent.kind === "deliver" && a.intent.message === q.id) this.remove(a.id);
    }
    // An explicit reply may also race a queued automatic responder.
    for (const t of this.tasks.values()) if (t.question === q.id && !terminal(t)) this.stop(t);
  }

  /** @param {Extract<Fact, {kind: "park"}>} fact @param {Task} task @param {Attempt} attempt */
  park(fact, task, attempt) {
    if (fact.grant !== attempt.grant || !fact.grant) {
      this.reason(task.id, "stale");
      return;
    }
    if (!fact.waitFor.length) throw new Error("Empty wait");
    uniqueIds(fact.waitFor.map(w => w.id));
    uniqueIds(fact.open.map(w => w.id));
    for (const item of fact.open) {
      if (!fact.waitFor.some(w => w.kind === item.kind && w.id === item.id)) {
        throw new Error("New work must be included in the wait");
      }
      if (item.kind === "question") {
        this.post({ ...item, from: task.target, task: task.id, attempt: attempt.id });
      } else if (item.kind === "task") {
        this.register({ id: item.id, lane: task.lane, owner: task.target, target: item.to,
          input: item.input, after: item.after, parentAttempt: attempt.id });
      } else {
        throw new Error("Unknown work kind");
      }
    }
    task.waitsFor = fact.waitFor.map(({ kind, id }) => {
      if (kind !== "task" && kind !== "question") throw new Error("Unknown wait kind");
      return { kind, id };
    });
    // If the answer preceded park, move unclaimed delivery onto the
    // next turn. Claimed or already delivered input must never be copied.
    for (const wait of task.waitsFor) {
      const answer = wait.kind === "question" && this.answers.get(wait.id);
      if (answer) this.withdraw(answer);
    }
    this.clearStart(attempt.id);
    task.status = "waiting";
    attempt.phase = "parked";
    delete attempt.grant;
  }

  /** @param {Task} task @param {Attempt} attempt @param {"succeeded" | "failed"} outcome @param {string} result */
  finish(task, attempt, outcome, result) {
    text(result);
    if (outcome !== "succeeded" && outcome !== "failed") throw new Error("Invalid outcome");
    this.clearStart(attempt.id);
    task.status = outcome;
    task.result = result;
    attempt.phase = "ended";
    // A response turn finishes with an answer to the original question.
    // It must not also wake the questioner with a generic result.
    if (task.notice) return;
    if (task.question) {
      const q = get(this.mail, task.question);
      if (q.kind !== "question") throw new Error("Invalid question task");
      if (outcome === "succeeded") {
        this.answer({ kind: "answer", id: this.key("answer"), task: q.task, attempt: q.attempt,
          from: task.target, to: q.from, replyTo: q.id, body: result });
      }
    } else {
      this.saveMail({ kind: "result", id: this.key("result"), from: task.target, to: task.owner,
        task: task.id, attempt: attempt.id, body: result, delivery: "pending" });
    }
  }

  /** @param {Extract<Fact, {kind: "park" | "report"}>} fact */
  worker(fact) {
    const attempt = get(this.attempts, fact.attempt);
    const task = get(this.tasks, attempt.task);
    if (this.event.actor !== task.target) throw new Error("Wrong worker");
    if (fact.kind === "report" && (attempt.resumed || fact.grant !== undefined) &&
        (!fact.grant || fact.grant !== (attempt.turnGrant ?? attempt.grant))) {
      this.reason(task.id, "stale");
      return;
    }
    if (task.current !== attempt.id || attempt.stopRequested || attempt.phase === "ended") {
      const conflict = task.current === attempt.id && fact.kind === "report" && !attempt.stopRequested &&
        (task.result !== fact.result || task.status !== fact.outcome);
      this.reason(task.id, conflict ? "conflict" : "stale");
      return;
    }
    if (attempt.phase === "parked") throw new Error("Cannot settle a parked turn");
    if (this.unclaimed(attempt.id)) throw new Error("Cannot settle an unclaimed turn");
    if (fact.kind === "park") this.park(fact, task, attempt);
    else this.finish(task, attempt, fact.outcome, fact.result);
  }

  /** @param {Id} attempt */
  unclaimed(attempt) {
    return [...this.pending.values()].some(a => a.state === "ready" &&
      startsTurn(a.intent) && a.guard?.attempt === attempt);
  }

  /** @param {Task} task */
  stop(task) {
    if (terminal(task) || task.status === "stopping") return;
    const attempt = task.current ? get(this.attempts, task.current) : undefined;
    if (!attempt) {
      task.status = "cancelled";
      delete task.dependencyFailed;
      return;
    }
    if (attempt.stopRequested) return;
    attempt.stopRequested = true;
    delete task.dependencyFailed;
    // Only descend into work created by this attempt, never shared prerequisites.
    for (const child of this.tasks.values()) {
      if (child.parentAttempt === attempt.id) this.stop(child);
    }
    for (const m of this.mail.values()) {
      if (m.kind !== "note" && m.attempt === attempt.id && m.delivery !== "accepted") {
        m.delivery = "suppressed";
      }
    }
    let unclaimed = false;
    for (const a of this.pending.values()) {
      if (a.guard?.attempt !== attempt.id || a.state !== "ready") continue;
      if (startsTurn(a.intent)) unclaimed = true;
      if (a.intent.kind !== "inspect") this.remove(a.id);
    }
    if (unclaimed || attempt.phase === "parked") {
      this.stopped(task, attempt);
    } else if (target(this.context, task.target)?.caps.cancel) {
      task.status = "stopping";
      this.enqueue({ kind: "cancel", attempt: attempt.id, target: task.target }, task);
    } else {
      attempt.phase = "unknown";
      task.status = "uncertain";
      this.reason(task.id, "unknown");
    }
  }

  /** @param {Task} task @param {Attempt} attempt */
  stopped(task, attempt) {
    attempt.phase = "ended";
    delete attempt.grant;
    task.status = "cancelled";
    for (const action of this.pending.values()) {
      if (action.guard?.attempt !== attempt.id) continue;
      const intent = action.intent;
      // A claimed start may already have consumed its attached notes.
      if (action.state !== "ready" && (intent.kind === "start" || intent.kind === "resume")) {
        for (const mid of intent.messageIds) {
          const message = get(this.mail, mid);
          if (message.to === intent.target && message.delivery === "pending") message.delivery = "unknown";
        }
      }
      this.remove(action.id);
    }
  }

  // Cancelling a ready dispatch returns its grant. For a claimed dispatch
  // stop() keeps ownership until the worker's exit has been confirmed.
  /** @param {Mail} m */
  withdraw(m) {
    for (const a of this.pending.values()) {
      if (a.state === "ready" && a.intent.kind === "deliver" && a.intent.message === m.id) {
        if (this.managed && a.redeliveryUntilMs !== undefined) a.state = "unknown";
        else this.remove(a.id);
      }
    }
    for (const task of this.tasks.values()) {
      if (task.question === m.id || task.notice === m.id) this.stop(task);
    }
  }

  /** @param {Task} task @param {Id} owner */
  handoff(task, owner) {
    id(owner, "new owner");
    if (task.owner === owner) return;
    task.owner = owner;
    task.epoch++;
    for (const m of this.mail.values()) {
      if (m.kind !== "question" || !m.followOwner || this.answers.has(m.id) ||
          m.attempt !== task.current) continue;
      this.withdraw(m);
      m.to = owner;
      if (m.delivery === "accepted") m.delivery = "pending";
    }
    // Replace only unclaimed intents. A claim already straddling the
    // handoff must be reconciled by the host, not blindly reissued.
    for (const a of [...this.pending.values()]) {
      if (a.guard?.task !== task.id) continue;
      if (a.state !== "ready") {
        this.reason(a.id, "unknown");
        continue;
      }
      this.remove(a.id);
      if (a.intent.kind === "deliver") continue; // route again with the new guard
      this.enqueue(a.intent, task);
    }
  }

  /** @param {Extract<Fact, {kind: "retry" | "stop" | "handoff"}>} fact */
  control(fact) {
    const task = get(this.tasks, fact.task);
    if (task.epoch !== fact.epoch) {
      this.reason(task.id, "stale");
      return;
    }
    if (task.owner !== this.event.actor) throw new Error("Wrong owner");
    if (fact.kind === "stop") return this.stop(task);
    if (fact.kind === "handoff") {
      if (!terminal(task) && !(task.current && get(this.attempts, task.current).stopRequested)) {
        this.handoff(task, fact.to);
      }
      else this.reason(task.id, "stale");
      return;
    }
    const old = task.current && get(this.attempts, task.current);
    if (task.status !== "failed" || !old || old.grant) {
      this.reason(task.id, "stale");
      return;
    }
    for (const m of this.mail.values()) {
      if (m.kind !== "note" && m.attempt === old.id && m.delivery !== "accepted") {
        this.withdraw(m);
        m.delivery = "suppressed";
      }
    }
    for (const a of this.pending.values()) {
      if (a.guard?.attempt === old.id && a.state === "ready") this.remove(a.id);
    }
    delete task.current;
    delete task.result;
    task.waitsFor = [];
    task.status = "ready";
  }

  /** @param {Extract<Fact, {kind: "receipt"}>} fact */
  receipt(fact) {
    const a = this.pending.get(fact.action);
    if (!a) {
      this.reason(fact.action, "stale");
      return;
    }
    const { intent } = a;
    const evidence = fact.evidence;
    if (!["accepted", "rejected", "unknown", "stopped"].includes(evidence)) {
      throw new Error("Unknown evidence");
    }
    if (intent.kind === "inspect") throw new Error("Submit evidence for the original action");
    if (this.managed && (intent.kind === "deliver" || fact.sendGeneration !== undefined)) {
      const current = a.sendGeneration ?? 1;
      const observed = fact.sendGeneration ?? 1;
      if (intent.kind !== "deliver" || observed < 1 || observed > current ||
          (observed < current && evidence !== "accepted") ||
          (current > 1 && observed === current && a.state === "ready")) {
        this.reason(a.id, "stale");
        return;
      }
    }
    const caps = target(this.context, intent.target)?.caps;
    if (evidence === "unknown") {
      a.state = "unknown";
      this.reason(a.id, "unknown");
      if (caps?.lookup && ![...this.pending.values()].some(p =>
        p.intent.kind === "inspect" && p.intent.original === a.id)) {
        this.enqueue({ kind: "inspect", target: intent.target, original: a.id });
      }
    } else {
      this.remove(a.id);
    }
    if (intent.kind === "deliver") {
      const m = get(this.mail, intent.message);
      if (m.delivery === "suppressed") return;
      if (evidence === "unknown") m.delivery = "unknown";
      else if (m.to !== intent.target) m.delivery = "pending";
      else if (evidence === "accepted") m.delivery = "accepted";
      else if (evidence === "rejected" && intent.route === "steer" && caps?.routes.includes("queue")) {
        m.delivery = "pending";
        this.enqueue({ ...intent, route: "queue" }, a.guard ? get(this.tasks, a.guard.task) : undefined);
      } else m.delivery = "rejected";
      return;
    }
    const attempt = get(this.attempts, intent.attempt);
    const task = get(this.tasks, attempt.task);
    if (attempt.id !== task.current || attempt.phase === "ended") {
      this.reason(a.id, "stale");
      return;
    }
    if (evidence === "stopped" || (attempt.stopRequested && evidence === "rejected" && startsTurn(intent))) {
      this.stopped(task, attempt);
    } else if (intent.kind === "cancel") {
      // Acknowledging a cancellation request is not proof of a stopped worker.
      if (evidence === "accepted") {
        task.status = "stopping";
        a.state = "inflight";
      } else {
        task.status = "uncertain";
        attempt.phase = "unknown";
        a.state = "unknown";
      }
      this.pending.set(a.id, a);
    } else if (evidence === "unknown") {
      attempt.phase = "unknown";
      task.status = "uncertain";
    } else if (evidence === "rejected") {
      delete attempt.grant;
      // A refused notification must not schedule itself again on every tick.
      const origin = task.notice ?? task.question;
      if (origin) {
        const m = get(this.mail, origin);
        if (m.delivery === "pending" && m.to === task.target) m.delivery = "rejected";
      }
      this.finish(task, attempt, "failed", "dispatch_rejected");
    } else {
      attempt.phase = "running";
      if (!attempt.stopRequested) task.status = "active";
      if (fact.session !== undefined) attempt.session = fact.session;
      if (fact.run !== undefined) attempt.run = fact.run;
      this.consumed(intent.messageIds, intent.target);
    }
  }

  // Only the host knows the transport's actual idempotency window.
  // Never recreate work or grant another permit to retransmit a message.
  /** @param {Extract<Fact, {kind: "redeliver"}>} fact */
  redeliver(fact) {
    const a = this.pending.get(fact.action);
    if (!a || a.state !== "unknown" || a.intent.kind !== "deliver") {
      this.reason(fact.action, "stale");
      return;
    }
    const { target: recipient, route, message } = a.intent;
    const endpoint = target(this.context, recipient);
    const m = get(this.mail, message);
    const task = a.guard && get(this.tasks, a.guard.task);
    if (m.to !== recipient || m.delivery !== "unknown" ||
        (task && (task.epoch !== a.guard?.epoch || task.current !== a.guard?.attempt))) {
      this.reason(a.id, "stale");
      return;
    }
    if (!endpoint?.caps.dedup || !endpoint.caps.routes.includes(route) ||
        !Number.isSafeInteger(fact.validUntilMs) || fact.validUntilMs <= this.context.nowMs ||
        endpoint.state === "held" || endpoint.state === "offline" ||
        (route === "steer" && endpoint.state !== "busy") ||
        (route === "wake" && endpoint.state !== "idle")) {
      this.reason(a.id, "unknown");
      return;
    }
    this.remove(a.id);
    a.state = "ready";
    if (this.managed) {
      const next = (a.sendGeneration ?? 1) + 1;
      if (!Number.isSafeInteger(next)) throw new RangeError("Invalid send generation");
      a.sendGeneration = next;
    }
    a.redeliveryUntilMs = fact.validUntilMs;
    this.pending.set(a.id, a);
    this.actions.push(a);
    m.delivery = "pending";
  }

  apply() {
    const { fact, actor } = this.event;
    if (["receipt", "tick", "release", "admit", "stopped", "redeliver"].includes(fact.kind) && actor !== "@host") {
      throw new Error("Host evidence required");
    }
    switch (fact.kind) {
      case "submit":
        this.register({ id: fact.task, lane: fact.lane, owner: actor,
          target: fact.to, input: fact.input, after: fact.after });
        break;
      case "post": this.post(fact.mail); break;
      case "redeliver": this.redeliver(fact); break;
      case "park":
      case "report": this.worker(fact); break;
      case "stop":
      case "retry":
      case "handoff": this.control(fact); break;
      case "stopped": {
        id(fact.grant, "grant");
        const a = get(this.attempts, fact.attempt);
        const task = get(this.tasks, a.task);
        if (task.current !== a.id || !a.stopRequested || a.phase === "ended" ||
            fact.grant !== (a.turnGrant ?? a.grant)) this.reason(a.id, "stale");
        else this.stopped(task, a);
        break;
      }
      case "release": {
        id(fact.grant, "grant");
        const attempt = [...this.attempts.values()].find(t => t.grant === fact.grant);
        if (!attempt) this.reason(fact.grant, "stale");
        else if (this.unclaimed(attempt.id)) throw new Error("Cannot release an unclaimed turn");
        else delete attempt.grant;
        break;
      }
      case "receipt": this.receipt(fact); break;
      case "tick": break;
      case "admit":
        if (this.context.admission !== "host") throw new Error("Kernel owns admission");
        id(fact.task, "task");
        id(fact.grant, "grant");
        break;
      default: throw new Error("Unknown event kind");
    }
  }

  reservedMessages() {
    const scheduled = new Set();
    for (const task of this.tasks.values()) {
      if (task.notice && !terminal(task)) scheduled.add(task.notice);
    }
    for (const a of this.pending.values()) {
      const intent = a.intent;
      if (intent.kind === "deliver") scheduled.add(intent.message);
      if (intent.kind === "start" || intent.kind === "resume") {
        for (const mid of intent.messageIds) scheduled.add(mid);
      }
    }
    return scheduled;
  }

  // A response to a parked worker belongs to its resume, not to a
  // separately scheduled prompt. Plain notes never start a model turn.
  /** @param {(mail: Mail, task?: Task) => boolean | "defer"} [canReceive] */
  route(canReceive) {
    const scheduled = this.reservedMessages();
    for (const t of this.tasks.values()) {
      if (t.question) {
        const q = get(this.mail, t.question);
        if (terminal(t) && q.to !== t.target) {
          // The old question worker has stopped after an ownership transfer.
          // It can no longer answer, and the new owner may now receive it.
          delete t.question;
        } else scheduled.add(t.question);
      }
    }
    for (const m of this.mail.values()) {
      if (m.delivery !== "pending" || scheduled.has(m.id)) continue;
      const task = m.kind === "note" ? undefined : get(this.tasks, m.task);
      const eligible = canReceive?.(m, task);
      if (eligible === "defer") continue;
      if (eligible === false) {
        m.delivery = "suppressed";
        this.reason(m.id, "recipient_changed");
        continue;
      }
      if (m.kind === "answer" && task?.waitsFor.some(w => w.kind === "question" && w.id === m.replyTo)) continue;
      if (m.kind === "result" && task?.parentAttempt) continue;
      const route = deliveryRoute(m, target(this.context, m.to));
      if (!route) continue;
      if (route === "wake" && this.context.admission === "kernel") {
        this.register({ id: this.key("inbox"), lane: task?.lane ?? m.from,
          owner: m.from, target: m.to, input: m.body, after: [],
          ...(m.kind === "question" ? { question: m.id, parentAttempt: m.attempt } : { notice: m.id }) });
      } else {
        this.enqueue({ kind: "deliver", target: m.to, message: m.id, route }, task);
      }
    }
  }

  /** @param {Task} task */
  messages(task) {
    const ids = [];
    if (!task.current && task.question) ids.push(task.question);
    if (!task.current && task.notice) ids.push(task.notice);
    const children = new Set();
    const reserved = this.reservedMessages();
    for (const wait of task.waitsFor) {
      if (wait.kind === "question") {
        const answer = get(this.answers, wait.id);
        if (answer.delivery === "pending" && !reserved.has(answer.id)) ids.push(answer.id);
      } else {
        children.add(get(this.tasks, wait.id).current);
      }
    }
    for (const m of this.mail.values()) {
      if (m.delivery !== "pending" || m.to !== task.target || reserved.has(m.id)) continue;
      if (m.kind === "note" || (m.kind === "result" && children.has(m.attempt))) ids.push(m.id);
    }
    return ids;
  }

  dispatch() {
    const admit = this.event.fact.kind === "admit" ? this.event.fact : undefined;
    const { selected: task, laneOrder } = choose(this.tasks.values(), this.attempts.values(),
      this.context, this, admit?.task, (subject, code) => this.reason(subject, code));
    this.laneOrder = laneOrder;
    if (!task) return;
    const grant = admit?.grant ?? this.key("grant");
    if (admit) {
      if (this.hostGrants?.includes(grant)) throw new Error("Reused host grant");
      this.hostGrants = [...(this.hostGrants ?? []), grant];
    }
    if ([...this.attempts.values()].some(a => a.grant === grant)) throw new Error("Grant already in use");
    const messageIds = this.messages(task);
    const resume = task.current !== undefined;
    const attempt = task.current ?? this.key("attempt");
    if (resume) {
      const existing = get(this.attempts, attempt);
      if (existing.phase !== "parked" || existing.grant) throw new Error("Attempt is not parked");
      existing.grant = grant;
      existing.turnGrant = grant;
      existing.resumed = true;
      existing.phase = "dispatching";
    } else {
      if (this.attempts.has(attempt)) throw new Error("Attempt id collision");
      this.attempts.set(attempt, { id: attempt, task: task.id, phase: "dispatching", grant,
        turnGrant: grant, stopRequested: false });
    }
    task.status = "active";
    task.current = attempt;
    task.waitsFor = [];
    this.lastLane = task.lane;
    this.enqueue({ kind: resume ? "resume" : "start", task: task.id, target: task.target,
      attempt, grant, messageIds }, task);
  }
}

/** @param {Snapshot} snapshot @param {Event} event @param {Context} context @returns {Decision} */
export function plan(snapshot, event, context) {
  return transition(snapshot, event, context, false);
}

/** @param {Snapshot} snapshot @param {Event} event @param {Context} context
 * @param {Parameters<typeof refresh>[3]} [held]
 * @param {Parameters<Transition["route"]>[0]} [canReceive] @returns {Decision} */
export function managedPlan(snapshot, event, context, held, canReceive) {
  const fact = event.fact;
  if (fact.kind === "report" && !fact.grant) throw new Error("Missing execution grant");
  if (fact.kind === "post" && fact.mail.kind === "answer") {
    const mail = fact.mail;
    const previous = snapshot.mail.find(m => m.kind === "answer" && m.replyTo === mail.replyTo);
    if (previous) {
      if (previous.from !== event.actor || event.actor !== mail.from || previous.to !== mail.to ||
          previous.kind !== "answer" || previous.task !== mail.task || previous.attempt !== mail.attempt) {
        throw new Error("Answer binding mismatch");
      }
      const code = previous.body === mail.body ? "duplicate" : "conflict";
      return { expectedRevision: snapshot.revision, next: snapshot, actions: [],
        reasons: [{ subject: mail.replyTo, code }] };
    }
  }
  return transition(snapshot, event, context, true, held, canReceive);
}

/** @param {Snapshot} snapshot @param {Event} event @param {Context} context @param {boolean} managed
 * @param {Parameters<typeof refresh>[3]} [held]
 * @param {Parameters<Transition["route"]>[0]} [canReceive] @returns {Decision} */
function transition(snapshot, event, context, managed, held, canReceive) {
  if (snapshot.schema !== 1 || event.schema !== 1) throw new Error("Unsupported schema");
  id(snapshot.scope, "scope");
  if (snapshot.scope !== event.scope) throw new Error("Scope mismatch");
  id(event.id, "event id");
  id(event.actor, "actor");
  if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
      snapshot.revision === Number.MAX_SAFE_INTEGER) throw new RangeError("Invalid revision");
  if (!Number.isSafeInteger(context.capacity) || context.capacity < 0 ||
      !Number.isFinite(context.nowMs)) throw new RangeError("Invalid capacity or clock");
  if (context.admission !== "kernel" && context.admission !== "host") throw new Error("Invalid admission mode");
  uniqueIds(context.eligible);

  const tx = new Transition(snapshot, event, context, managed);
  tx.apply();
  if (!tx.reasons.some(r => r.code === "stale" || r.code === "conflict")) {
    if (canReceive && event.fact.kind === "stop") {
      const stopped = get(tx.tasks, event.fact.task);
      for (const m of tx.mail.values()) {
        if (m.kind !== "result" || m.task !== stopped.id ||
            (m.delivery !== "pending" && m.delivery !== "unknown")) continue;
        tx.withdraw(m);
        m.delivery = "suppressed";
      }
    }
    tx.route(canReceive);
    refresh(tx.tasks, tx.mail, tx.answers, held);
    if (!tx.actions.some(a => startsTurn(a.intent))) tx.dispatch();
  }
  const next = { ...snapshot, revision: snapshot.revision + 1,
    tasks: [...tx.tasks.values()], attempts: [...tx.attempts.values()],
    mail: [...tx.mail.values()], pending: [...tx.pending.values()],
    ...(tx.lastLane === undefined ? {} : { lastLane: tx.lastLane }),
    ...(tx.laneOrder === undefined ? {} : { laneOrder: tx.laneOrder }),
    ...(tx.hostGrants === undefined ? {} : { hostGrants: tx.hostGrants }) };
  return { expectedRevision: snapshot.revision, next, actions: tx.actions, reasons: tx.reasons };
}
