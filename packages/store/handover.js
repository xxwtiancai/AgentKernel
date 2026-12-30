/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { HandoverAuthority, HandoverOrigin, HandoverTicket, SessionHandover, SessionMove, SessionPosition, SessionReceipt, SessionWriter } from "../agentkernel/handover.js" */
/** @import { NumberedItem, StreamBinding } from "../agentkernel/stream.js" */
import { id } from "../core/graph.js";
import { trackRemote } from "../core/placement.js";
import { canonical } from "../core/wire.js";
import { checkJournal } from "./migration.js";
import { openStream } from "./stream.js";
import { transaction } from "./transaction.js";

/** @param {string} code @returns {never} */
function refuse(code) {
  throw Object.assign(new Error("Session handover " + code), { code });
}

/** @template T @param {T} value @returns {T} */
function copy(value) {
  return JSON.parse(canonical(value));
}

/** @param {SessionWriter} writer */
function validate(writer) {
  id(writer.session);
  id(writer.target.environmentId);
  id(writer.target.instance);
  for (const n of [writer.target.pairGeneration, writer.connectionGeneration]) {
    if (!Number.isSafeInteger(n) || n < 1) throw new TypeError("Invalid pairing or connection");
  }
}

/** @param {Function} fn */
function synchronous(fn) {
  if (typeof fn !== "function" || Object.prototype.toString.call(fn) !== "[object Function]") {
    throw new TypeError("Expected synchronous session storage");
  }
}

/** @param {Connection} db @param {HandoverOrigin} original @param {() => HandoverAuthority} current
 * @returns {SessionHandover} */
export function openHandover(db, original, current) {
  const origin = copy(original);
  const { operation, remoteTask } = origin;
  id(remoteTask);
  const { key } = trackRemote(operation);
  if (canonical(operation) !== key) throw new TypeError("Invalid handover origin");
  const identity = canonical(origin);
  const { scope, session } = operation;
  const route = canonical([scope, session]);
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_session_writers (
    route TEXT PRIMARY KEY, origin TEXT NOT NULL, state TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_session_aliases (
    alias TEXT PRIMARY KEY, route TEXT NOT NULL, writer TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_session_inputs (
    route TEXT NOT NULL, sequence INTEGER NOT NULL, item TEXT NOT NULL, entry TEXT NOT NULL,
    PRIMARY KEY(route,sequence), UNIQUE(route,item)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_session_moves (
    route TEXT NOT NULL, request TEXT NOT NULL, ticket TEXT NOT NULL, receipt TEXT, alias TEXT NOT NULL,
    PRIMARY KEY(route,request)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_session_clear (
    route TEXT NOT NULL, request TEXT NOT NULL, PRIMARY KEY(route,request)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS agentkernel_session_destination ON agentkernel_session_moves(alias);
  CREATE UNIQUE INDEX IF NOT EXISTS agentkernel_pending_session_alias
    ON agentkernel_session_moves(alias) WHERE receipt IS NULL`);
  const find = db.prepare("SELECT origin,state FROM agentkernel_session_writers WHERE route=?");
  const alias = db.prepare("SELECT route,writer FROM agentkernel_session_aliases WHERE alias=?");
  const reserved = db.prepare("SELECT route FROM agentkernel_session_moves WHERE alias=? AND receipt IS NULL");
  const uncleared = db.prepare(`SELECT ticket,receipt FROM agentkernel_session_moves m
    LEFT JOIN agentkernel_session_clear c USING(route,request)
    WHERE m.alias=? AND m.receipt IS NOT NULL AND c.route IS NULL`);
  const cleared = db.prepare("SELECT 1 FROM agentkernel_session_clear WHERE route=? AND request=?");
  const confirmClear = db.prepare("INSERT INTO agentkernel_session_clear VALUES (?,?)");
  const save = db.prepare("UPDATE agentkernel_session_writers SET state=? WHERE route=?");
  const command = db.prepare("SELECT entry FROM agentkernel_session_inputs WHERE route=? AND item=?");
  const byNumber = db.prepare("SELECT entry FROM agentkernel_session_inputs WHERE route=? AND sequence=?");
  const transfer = db.prepare("SELECT ticket,receipt FROM agentkernel_session_moves WHERE route=? AND request=?");

  function authority() {
    const auth = current();
    if (auth?.authorized !== true || auth.authoritative !== true || canonical(auth.origin) !== identity) refuse("denied");
    const actor = copy(auth.actor);
    validate(actor);
    return { actor, ...(auth.move && { move: copy(auth.move) }), sourceFenced: auth.sourceFenced === true,
      cleanupApproved: auth.cleanupApproved === true,
      workspaceRead: auth.workspaceRead === true, subscriptionConfirmed: auth.subscriptionConfirmed === true };
  }

  /** @template T @param {(auth: ReturnType<typeof authority>) => T} run */
  function guarded(run) {
    if (db.isTransaction) throw new Error("Handover requires a committed connection");
    return transaction(db, () => {
      const auth = authority();
      const before = canonical(auth);
      const result = run(auth);
      if (canonical(authority()) !== before) refuse("denied");
      return result;
    });
  }

  /** @returns {SessionPosition} */
  function read() {
    const row = find.get(route);
    if (row?.origin !== identity || typeof row.state !== "string") refuse("conflict");
    return JSON.parse(row.state);
  }

  /** @param {SessionWriter} writer @param {boolean} bind */
  function reserve(writer, bind) {
    const name = canonical([scope, writer.session]);
    const hold = reserved.get(name);
    if (hold && hold.route !== route) refuse("conflict");
    // Older journals have no cleanup receipt. A nonempty withdrawal can still own staged rows.
    for (const prior of uncleared.all(name)) {
      if (JSON.parse(String(prior.receipt)).kind === "withdrawn" &&
          JSON.parse(String(prior.ticket)).through > 0) refuse("conflict");
    }
    const row = alias.get(name);
    if (row) {
      if (row.route !== route || typeof row.writer !== "string") refuse("conflict");
      const prior = /** @type {SessionWriter} */ (JSON.parse(row.writer));
      if (canonical(prior.target) !== canonical(writer.target) ||
          writer.connectionGeneration <= prior.connectionGeneration) refuse("stale");
    }
    if (bind) db.prepare(`INSERT INTO agentkernel_session_aliases VALUES (?,?,?)
      ON CONFLICT(alias) DO UPDATE SET writer=excluded.writer`).run(name, route, canonical(writer));
  }

  /** @param {SessionMove} input @param {ReturnType<typeof authority>} auth @param {"source" | "destination"} side */
  function permit(input, auth, side) {
    const { id: request, epoch, source, destination } = input;
    if (!auth.move || canonical(auth.move) !== canonical({ id: request, epoch, source, destination }) ||
        canonical(auth.actor) !== canonical(input[side])) refuse("denied");
  }

  /** @param {HandoverTicket} ticket */
  function pending(ticket) {
    const state = read();
    if (state.kind !== "importing" || canonical(ticket) !== canonical(state.ticket)) refuse("conflict");
  }

  /** @param {HandoverTicket} ticket */
  function inbox(ticket) {
    /** @type {StreamBinding} */
    const stream = { scope, source: "session-handover", run: identity, partition: ticket.id,
      recipient: canonical(ticket.destination), protocol: "sparse", generation: ticket.epoch };
    const log = openStream(db, stream);
    const actor = /** @type {const} */ ({ principal: "@host", authorized: true, stream });
    return { log, actor };
  }

  /** @param {number} sequence @returns {NumberedItem} */
  function lookup(sequence) {
    if (!Number.isSafeInteger(sequence) || sequence < 1) refuse("gap");
    const raw = byNumber.get(route, String(sequence))?.entry;
    if (typeof raw !== "string") refuse("gap");
    return JSON.parse(raw);
  }

  /** @param {HandoverTicket} raw @param {Parameters<SessionHandover["activate"]>[1]} [activate]
   * @returns {SessionReceipt} */
  function finish(raw, activate) {
    const ticket = copy(raw);
    const kind = activate ? "activated" : "withdrawn";
    return guarded(auth => {
      permit(ticket, auth, activate ? "destination" : "source");
      const request = canonical(ticket.id);
      const row = transfer.get(route, request);
      if (!row || row.ticket !== canonical(ticket)) refuse("conflict");
      if (typeof row.receipt === "string") {
        const receipt = /** @type {SessionReceipt} */ (JSON.parse(row.receipt));
        if (receipt.kind !== kind) refuse("conflict");
        return receipt;
      }
      pending(ticket);
      const { through, source, destination } = ticket;
      if (activate) {
        if (!auth.sourceFenced || !auth.workspaceRead || !auth.subscriptionConfirmed) refuse("denied");
        const { log, actor } = inbox(ticket);
        const end = /** @type {const} */ ({ kind: "page", after: through, next: through + 1, items: [] });
        const result = log.commit(end, { ...actor, proof: { stream: actor.stream, page: end } }, () => false);
        if (result.outcome !== "applied") refuse("gap");
        reserve(destination, true);
        if (activate(copy(destination)) !== true) refuse("unconfirmed");
      }
      const writer = activate ? destination : source;
      const epoch = ticket.epoch + 1;
      /** @type {SessionReceipt} */
      const receipt = { kind, writer, epoch };
      save.run(canonical({ kind: "active", through, writer, epoch }), route);
      db.prepare("UPDATE agentkernel_session_moves SET receipt=? WHERE route=? AND request=?")
        .run(canonical(receipt), route, request);
      return receipt;
    });
  }

  return {
    register() {
      return guarded(({ actor }) => {
        if (actor.session !== session || canonical(actor.target) !== canonical(operation.target)) refuse("denied");
        if (find.get(route)) {
          const state = read();
          if (state.kind !== "active" || state.epoch !== 1 || canonical(state.writer) !== canonical(actor)) refuse("stale");
          return "duplicate";
        }
        reserve(actor, true);
        const state = { kind: "active", writer: actor, epoch: 1, through: 0 };
        db.prepare("INSERT INTO agentkernel_session_writers VALUES (?,?,?)").run(route, identity, canonical(state));
        return "applied";
      });
    },
    inspect() {
      return guarded(auth => {
        const state = read();
        if (state.kind === "importing") {
          permit(state.ticket, auth, canonical(auth.actor) === canonical(state.ticket.source) ? "source" : "destination");
        } else if (canonical(auth.actor) !== canonical(state.writer)) refuse("stale");
        return state;
      });
    },
    write(epoch, item, apply) {
      synchronous(apply);
      const input = copy(item);
      id(input.id);
      return guarded(({ actor }) => {
        const state = read();
        if (state.kind !== "active" || epoch !== state.epoch || canonical(state.writer) !== canonical(actor)) refuse("stale");
        const name = canonical(input.id);
        const prior = command.get(route, name);
        if (prior) {
          if (typeof prior.entry !== "string" || canonical(JSON.parse(prior.entry).value) !== canonical(input.value)) {
            refuse("conflict");
          }
          return "duplicate";
        }
        const sequence = state.through + 1;
        const entry = { id: input.id, sequence, value: input.value };
        db.prepare("INSERT INTO agentkernel_session_inputs VALUES (?,?,?,?)")
          .run(route, sequence, name, canonical(entry));
        if (apply(entry, copy(actor)) !== true) refuse("unconfirmed");
        save.run(canonical({ ...state, through: sequence }), route);
        return "applied";
      });
    },
    prepare(raw) {
      const move = copy(raw);
      id(move.id);
      validate(move.destination);
      return guarded(auth => {
        permit(move, auth, "source");
        const state = read();
        const request = canonical(move.id);
        const existing = transfer.get(route, request);
        if (existing) {
          if (existing.receipt !== null || state.kind !== "importing" ||
              existing.ticket !== canonical(state.ticket) ||
              existing.ticket !== canonical({ ...move, origin, through: state.ticket.through })) {
            refuse("conflict");
          }
          return state.ticket;
        }
        if (state.kind !== "active" || move.epoch !== state.epoch || canonical(state.writer) !== canonical(move.source)) {
          refuse("stale");
        }
        reserve(move.destination, false);
        const ticket = { ...move, origin: copy(origin), through: state.through };
        db.prepare("INSERT INTO agentkernel_session_moves VALUES (?,?,?,NULL,?)")
          .run(route, request, canonical(ticket), canonical([scope, move.destination.session]));
        confirmClear.run(route, request);
        save.run(canonical({ kind: "importing", ticket }), route);
        return ticket;
      });
    },
    export(raw, sequence) {
      const ticket = copy(raw);
      return guarded(auth => {
        permit(ticket, auth, "source");
        pending(ticket);
        if (sequence > ticket.through) refuse("gap");
        return { ticket, entry: lookup(sequence) };
      });
    },
    stage(packet, store) {
      synchronous(store);
      const { ticket, entry } = copy(packet);
      return guarded(auth => {
        permit(ticket, auth, "destination");
        pending(ticket);
        const n = entry.sequence;
        if (n > ticket.through || canonical(lookup(n)) !== canonical(entry)) refuse("conflict");
        const { actor, log } = inbox(ticket);
        const page = /** @type {const} */ ({ kind: "page", after: n - 1, next: n, items: [entry] });
        const result = log.commit(page, { ...actor, proof: { stream: actor.stream, page } }, () => store(copy(entry)));
        if (result.outcome === "duplicate") return "duplicate";
        if (result.outcome !== "applied" || result.applied !== 1) refuse("gap");
        if (n === 1) db.prepare("DELETE FROM agentkernel_session_clear WHERE route=? AND request=?")
          .run(route, canonical(ticket.id));
        return "applied";
      });
    },
    position(raw) {
      const ticket = copy(raw);
      guarded(auth => { permit(ticket, auth, "destination"); pending(ticket); });
      const { actor, log } = inbox(ticket);
      const value = log.read(actor);
      guarded(auth => { permit(ticket, auth, "destination"); pending(ticket); });
      if (typeof value !== "number" || value > ticket.through) refuse("conflict");
      return value;
    },
    activate(ticket, switchWriter) {
      synchronous(switchWriter);
      return finish(ticket, switchWriter);
    },
    withdraw(ticket) { return finish(ticket); },
    cleanup(raw, clear) {
      synchronous(clear);
      const ticket = copy(raw);
      return guarded(auth => {
        permit(ticket, auth, "destination");
        if (!auth.cleanupApproved) refuse("denied");
        const request = canonical(ticket.id);
        const row = transfer.get(route, request);
        if (row?.ticket !== canonical(ticket) || canonical(ticket.origin) !== identity ||
            typeof row.receipt !== "string" || JSON.parse(row.receipt).kind !== "withdrawn") refuse("conflict");
        if (!ticket.through || cleared.get(route, request)) return "duplicate";
        if (clear(ticket) !== true) refuse("unconfirmed");
        confirmClear.run(route, request);
        return "applied";
      });
    },
  };
}
