/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { FlowOptions } from "../agentkernel/flows.js" */
/** @import { Board, BoardActor, BoardCard, BoardEvent, BoardPermission, BoardRun, BoardTask, BoardWrite } from "../agentkernel/board.js" */
import { id, uniqueIds } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { openFlowDriver } from "./flows.js";
import { openTriggers } from "./triggers.js";
import { transaction } from "./transaction.js";

/** @typedef {{ id: string, principal: string, body?: string }} Change */
/** @typedef {{ attempt: BoardWrite, writer: string, status: "inflight" | "unknown" | "accepted" | "retry" }} Effect */
/** @typedef {{ sequence: number, principal: string, passed: boolean }} Vote */
/** @typedef {{ item: string, config: BoardTask, revision: number, head: string | null, closed: boolean,
 * hold?: string, check?: Vote, approve?: Vote, through: number, attempts: number, changes: Change[], failed?: boolean,
 * active?: { run: BoardRun, actor: string }, completed?: BoardRun, effects: Effect[] }} Card */

/** @param {string} code @returns {never} */
function refuse(code) {
  throw Object.assign(new Error("Board operation " + code), { code });
}

/** @param {number} value */
function positive(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError("Invalid board revision");
}

/** @param {Extract<BoardEvent, { kind: "create" }>} event @returns {Card} */
function initial(event) {
  const { item, id: delivery, kind, revision, head, ...config } = event;
  for (const value of [config.title, config.workflow, config.version]) id(value);
  for (const value of [config.owner, config.thread, config.goal, config.team, config.batch, config.milestone, head]) {
    if (value !== undefined) id(value);
  }
  if (config.priority !== undefined && !Number.isSafeInteger(config.priority)) throw new TypeError("Invalid priority");
  if (config.approval !== undefined && typeof config.approval !== "boolean") throw new TypeError("Invalid approval");
  if (config.labels !== undefined) uniqueIds(config.labels);
  if (config.after !== undefined) uniqueIds(config.after);
  const fields = ["title", "workflow", "version", "owner", "thread", "goal", "team", "batch",
    "milestone", "priority", "after", "approval", "labels"];
  if (Object.keys(config).some(k => !fields.includes(k))) throw new TypeError("Invalid board task");
  return { item, config, revision, head: head ?? null, closed: false, through: 0, attempts: 0, changes: [], effects: [] };
}

/** @param {Connection} db @param {string} scope @param {string} source @param {FlowOptions} [options] @returns {Board} */
export function openBoard(db, scope, source, options) {
  return openBoardDriver(db, scope, source, options).board;
}

/** @param {Connection} db @param {string} scope @param {string} source @param {FlowOptions} [options] */
export function openBoardDriver(db, scope, source, options) {
  id(scope);
  id(source);
  const root = canonical(["board", scope, source]);
  const { flows, bump } = openFlowDriver(db, scope, options);
  const triggers = openTriggers(db, root);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_cards (
    board TEXT NOT NULL, item TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(board,item)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_board_inputs (
    board TEXT NOT NULL, delivery TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(board,delivery)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_board_endings (
    board TEXT NOT NULL, run TEXT NOT NULL, item TEXT NOT NULL, actor TEXT NOT NULL, PRIMARY KEY(board,run)
  ) STRICT`);
  const read = db.prepare("SELECT data FROM agentkernel_cards WHERE board=? AND item=?");
  const all = db.prepare("SELECT data FROM agentkernel_cards WHERE board=? ORDER BY item");
  const saveCard = db.prepare("INSERT OR REPLACE INTO agentkernel_cards VALUES (?,?,?)");
  const prior = db.prepare("SELECT payload FROM agentkernel_board_inputs WHERE board=? AND delivery=?");
  const receive = db.prepare("INSERT INTO agentkernel_board_inputs VALUES (?,?,?)");
  const ended = db.prepare("SELECT actor,item FROM agentkernel_board_endings WHERE board=? AND run=?");
  const end = db.prepare("INSERT INTO agentkernel_board_endings VALUES (?,?,?,?)");

  /** @template T @param {() => T} action @returns {T} */
  function guarded(action) {
    return transaction(db, () => {
      flows.watermark();
      return action();
    });
  }

  /** @param {BoardActor} actor @param {BoardPermission} permission */
  function authorize(actor, permission) {
    if (actor.authorized !== true || actor.scope !== scope || actor.source !== source ||
        !Array.isArray(actor.permissions) || !actor.permissions.includes(permission) ||
        !Number.isSafeInteger(actor.generation) || actor.generation < 1 ||
        permission === "approve" && actor.human !== true) refuse("denied");
    id(actor.instance);
    id(actor.principal);
    return canonical([actor.principal, actor.instance, actor.generation]);
  }

  /** @param {string} item @returns {Card} */
  function load(item) {
    id(item);
    const data = read.get(root, canonical(item))?.data;
    if (typeof data !== "string") refuse("missing");
    return JSON.parse(data);
  }

  /** @param {Card} card */
  function save(card) {
    saveCard.run(root, canonical(card.item), canonical(card));
  }

  /** @param {Card} card @param {Map<string,BoardCard>} [cache] @returns {BoardCard} */
  function snapshot(card, cache = new Map()) {
    const { item, config, revision, head, hold, active, completed } = card;
    const reasons = [];
    let outdated = completed && config.approval && completed.approvalSequence !== card.approve?.sequence;
    if (hold) reasons.push(hold);
    if (config.approval && !card.approve?.passed) reasons.push("approval");
    for (const dep of config.after ?? []) {
      const parent = cache.get(dep) ?? snapshot(load(dep), cache);
      if (parent.column !== "done") reasons.push("dependency:" + dep);
      if (completed && !completed.prerequisites.includes(parent.completed?.id ?? "")) outdated = true;
    }
    const pending = card.changes.length;
    const column = card.closed ? "closed" : active ? "running" : reasons.length ? "blocked" :
      card.failed ? "failed" : pending || !completed || outdated ? "ready" : head && !card.check?.passed ? "review" : "done";
    /** @type {BoardCard} */
    const result = { ...config, item, revision, head, column, reasons, pending,
      ...(hold && { hold }), ...(active && { active: active.run }), ...(completed && !outdated && { completed }) };
    cache.set(item, result);
    return result;
  }

  /** @param {Card} card */
  function prerequisites(card) {
    return (card.config.after ?? []).map(dep => load(dep).completed?.id ?? "");
  }

  /** @param {Card} card */
  function cancel(card) {
    if (card.active && flows.read(card.active.run.id).status === "active") {
      flows.cancel(card.active.run.id, "Board revision changed");
    }
  }

  /** @type {Board} */
  const board = {
    apply(event, actor) {
      const { kind, item } = event;
      authorize(actor, kind === "approve" || kind === "check" ? kind : kind === "comment" ? "receive" : "manage");
      if (["principal", "source", "scope", "origin", "permissions", "authorized", "retiredRun"].some(k => Object.hasOwn(event, k))) {
        refuse("invalid");
      }
      id(item);
      id(event.id);
      if (kind !== "comment") positive(event.revision);
      const payload = canonical([actor.principal, actor.origin ?? null, event]);
      const key = canonical([item, event.id]);
      return guarded(() => {
        const previous = prior.get(root, key);
        if (previous) {
          if (previous.payload !== payload) refuse("conflict");
          return "duplicate";
        }
        receive.run(root, key, payload);
        bump();
        const card = kind === "create" ? initial(event) : load(item);
        if (kind === "create") {
          if (read.get(root, canonical(item))) refuse("conflict");
          for (const dep of card.config.after ?? []) load(dep);
          triggers.define({ id: item, version: card.config.version, source,
            kind: card.head ? "pull_request" : card.config.thread ? "chat" : "issue" });
        } else if (kind === "comment") {
          id(event.body);
          if (actor.origin !== undefined) {
            id(actor.origin);
            if (card.effects.some(e => e.attempt.id === actor.origin && e.attempt.attempt > 0)) return "echo";
          }
        } else if (kind === "check" || kind === "approve") {
          positive(event.sequence);
          if (typeof event.passed !== "boolean" || kind === "check" && !card.head) refuse("invalid");
          if (card.closed || card.revision !== event.revision || card.head !== event.head ||
              event.sequence <= (card[kind]?.sequence ?? 0)) return "stale";
          card[kind] = { sequence: event.sequence, principal: actor.principal, passed: event.passed };
          if (kind === "approve" && card.config.approval && !event.passed) cancel(card);
          save(card);
          return "applied";
        } else {
          if (event.revision <= card.revision) return "stale";
          switch (event.kind) {
            case "close": card.closed = true; break;
            case "reopen": card.closed = false; break;
            case "hold": id(event.reason); card.hold = event.reason; break;
            case "release": delete card.hold; break;
            case "edit": id(event.title); card.config = { ...card.config, title: event.title }; break;
            case "assign": id(event.owner); card.config = { ...card.config, owner: event.owner }; break;
            case "head":
              if (!card.head) refuse("invalid");
              id(event.head);
              card.head = event.head;
              break;
            case "retry": break;
            default: refuse("invalid");
          }
          cancel(card);
          card.revision = event.revision;
          delete card.approve;
          delete card.check;
          delete card.failed;
        }
        delete card.completed;
        card.through++;
        card.changes.push({ id: event.id, principal: actor.principal, ...(kind === "comment" && { body: event.body }) });
        save(card);
        return "applied";
      });
    },
    read(item, actor) {
      authorize(actor, "read");
      return guarded(() => snapshot(load(item)));
    },
    list(actor) {
      authorize(actor, "read");
      const cache = new Map();
      return guarded(() => all.all(root).map(row => snapshot(JSON.parse(String(row.data)), cache))
        .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0)));
    },
    claim(item, actor) {
      const binding = authorize(actor, "claim");
      return guarded(() => {
        const card = load(item);
        const { owner, version, workflow, thread } = card.config;
        if (owner && owner !== actor.principal) refuse("denied");
        if (snapshot(card).column !== "ready") return;
        delete card.completed;
        const dependencies = prerequisites(card);
        const input = { item, revision: card.revision, through: card.through, head: card.head,
          session: canonical([scope, source, item, thread ?? null]), owner: actor.principal, prerequisites: dependencies,
          approvalSequence: card.approve?.sequence ?? 0,
          events: card.changes.map(change => change.id) };
        const delivery = canonical([card.through, dependencies, ++card.attempts]);
        const status = triggers.deliver(item, { id: delivery, source, kind: card.head ? "pull_request" : thread ? "chat" : "issue",
          payload: input });
        if (status !== "queued") refuse("conflict");
        const occurrence = triggers.claim(item, event => {
          if (!("payload" in event.input) || event.input.id !== delivery) refuse("conflict");
          const run = { ...input, id: event.key };
          if (flows.start({ id: run.id, workflow, version, input: { ...input,
            comments: card.changes.filter(change => change.body !== undefined) } }) !== "applied") refuse("conflict");
          card.active = { run, actor: binding };
          save(card);
          return true;
        });
        if (!occurrence) refuse("clock");
        return card.active?.run;
      });
    },
    finish(item, run, actor) {
      const retire = actor.retiredRun === run;
      const binding = authorize(actor, retire ? "retire" : "claim");
      return guarded(() => {
        const previous = ended.get(root, canonical(run));
        if (previous) {
          if (previous.item !== canonical(item) || previous.actor !== binding) refuse("denied");
          return "duplicate";
        }
        const card = load(item);
        const active = card.active;
        if (!active || active.run.id !== run || !retire && active.actor !== binding) refuse("denied");
        const result = flows.read(run);
        if (retire && result.status !== "cancelled") refuse("denied");
        if (result.status === "active" || result.inflight.length && !retire) refuse("unsettled");
        const work = active.run;
        delete card.active;
        end.run(root, canonical(run), canonical(item), binding);
        bump();
        const view = snapshot(card);
        if (card.closed || work.revision !== card.revision || view.reasons.length ||
            card.config.approval && work.approvalSequence !== card.approve?.sequence ||
            canonical(prerequisites(card)) !== canonical(work.prerequisites)) {
          save(card);
          return "stale";
        }
        if (result.status !== "done") {
          card.failed = true;
          save(card);
          return "failed";
        }
        card.changes.splice(0, work.events.length);
        if (!card.changes.length) {
          card.completed = work;
          /** @type {BoardWrite} */
          const intent = { id: canonical([root, run, "publish"]), source, scope, item,
            kind: card.head ? "merge_ready" : "status",
            revision: work.revision, through: work.through, head: work.head, run, attempt: 0 };
          card.effects.push({ attempt: intent, writer: "", status: "retry" });
        }
        save(card);
        if (card.changes.length) return "continued";
        return card.head && !card.check?.passed ? "review" : "done";
      });
    },
    take(item, actor) {
      const writer = authorize(actor, "write");
      if (db.isTransaction) refuse("uncommitted");
      return guarded(() => {
        const card = load(item);
        if (snapshot(card).column !== "done" || card.effects.some(e => ["inflight", "unknown"].includes(e.status))) return;
        const effect = card.effects.find(e => e.status === "retry" && e.attempt.run === card.completed?.id);
        if (!effect) return;
        effect.attempt = { ...effect.attempt, attempt: effect.attempt.attempt + 1 };
        effect.status = "inflight";
        effect.writer = writer;
        save(card);
        bump();
        return effect.attempt;
      });
    },
    outstanding(item, actor) {
      const writer = authorize(actor, "write");
      return guarded(() => {
        const entry = load(item).effects.find(e => e.status === "inflight" || e.status === "unknown");
        if (entry && entry.writer !== writer) refuse("denied");
        return entry?.attempt;
      });
    },
    record(write, evidence, actor) {
      const writer = authorize(actor, "write");
      if (!["unknown", "accepted", "not-sent"].includes(evidence)) refuse("invalid");
      return guarded(() => {
        const card = load(write.item);
        const effect = card.effects.find(e => e.attempt.id === write.id);
        if (!effect) refuse("missing");
        if (effect.attempt.attempt !== write.attempt) return "stale";
        if (effect.writer !== writer) refuse("denied");
        if (canonical(write) !== canonical(effect.attempt)) refuse("conflict");
        if (effect.status === "accepted") return evidence === "accepted" ? "duplicate" : "stale";
        if (effect.status === "retry") return evidence === "not-sent" ? "duplicate" : "stale";
        const next = evidence === "not-sent" ? "retry" : evidence;
        if (effect.status !== next) {
          effect.status = next;
          save(card);
          bump();
        }
        if (card.completed?.id !== write.run || snapshot(card).column !== "done") return "stale";
        return next;
      });
    },
  };
  return { board, flows, bump, guarded };
}
