/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { ProcessBinding, ProcessReceipt } from "../agentkernel/process.js" */
/** @import { StreamAuthority } from "../agentkernel/stream.js" */
/** @import { Terminal, TerminalOptions, TerminalAccess, TerminalCursor, TerminalHistory, TerminalInput } from "../agentkernel/terminal.js" */
import { isAbsolute } from "node:path";
import { execPath } from "node:process";
import { id, uniqueIds } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { openStream } from "../store/stream.js";
import { transaction } from "../store/transaction.js";
import { createProcessSession } from "./process.js";

/** @param {string} code @returns {never} */
function fail(code) {
  throw Object.assign(new Error("Terminal " + code), { code });
}

/** @param {number} n @param {number} [max] */
function count(n, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new RangeError("Invalid terminal limit or position");
}

/** @param {Connection} db @param {TerminalOptions} options @param {() => TerminalAccess} current
 * @returns {Terminal} */
export function openTerminal(db, options, current) {
  const { worker, cwd, timeoutMs, capacity = 32, retain = 1024 } = options;
  const initial = canonical(options.input);
  const key = canonical(options.terminal);
  const address = /** @type {TerminalOptions["terminal"]} */ (JSON.parse(key));
  const { scope, workspace, pane, instance, generation, sessionId, taskId, rootTaskId, attemptId, grant } = address;
  for (const field of [scope, workspace, pane, instance, sessionId, taskId, rootTaskId, attemptId, grant]) id(field);
  count(generation);
  count(capacity, 32);
  count(retain, 4096);
  const choices = [...options.choices];
  uniqueIds(choices);
  if (!isAbsolute(worker) || !isAbsolute(cwd) || !choices.length ||
      choices.some(choice => !/^[A-Za-z0-9_.-]{1,64}$/u.test(choice))) fail("invalid");
  const area = canonical([scope, workspace]);
  const slot = canonical([scope, workspace, pane]);
  /** @type {StreamAuthority} */
  const source = { principal: "@host", authorized: true, stream: {
    scope, source: "terminal", partition: slot, run: attemptId, recipient: instance, generation, protocol: "dense"
  } };
  const inputs = openStream(db, source.stream);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_terminals (
      address TEXT PRIMARY KEY, area TEXT NOT NULL, slot TEXT NOT NULL, generation INTEGER NOT NULL,
      instance TEXT UNIQUE NOT NULL, attempt TEXT UNIQUE NOT NULL, permit TEXT UNIQUE NOT NULL,
      holder TEXT NOT NULL, lease INTEGER NOT NULL, size INTEGER NOT NULL,
      through INTEGER NOT NULL DEFAULT 0, receipt TEXT, occupied INTEGER NOT NULL DEFAULT 1,
      UNIQUE(slot,generation)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS agentkernel_terminal_deliveries (
      address TEXT NOT NULL, sequence INTEGER NOT NULL, message TEXT NOT NULL,
      submitted INTEGER NOT NULL DEFAULT 0, acknowledged INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(address,sequence)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS agentkernel_terminal_frames (
      address TEXT NOT NULL, offset INTEGER NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY(address,offset)
    ) STRICT`);
  const read = db.prepare("SELECT * FROM agentkernel_terminals WHERE address=?");
  // Older archives retain the committed stream position but have no transport receipts.
  const priorPosition = Number(inputs.read(source));
  const reserve = db.prepare("INSERT INTO agentkernel_terminal_deliveries(address,sequence,message) VALUES (?,?,?)");
  const submitted = db.prepare("UPDATE agentkernel_terminal_deliveries SET submitted=1 WHERE address=? AND sequence=?");
  const acknowledge = db.prepare(`UPDATE agentkernel_terminal_deliveries SET submitted=1,acknowledged=1
    WHERE address=? AND sequence=? AND message=?`);
  const deliveryHead = db.prepare(`SELECT COALESCE(MAX(sequence),0) AS reserved,
    COALESCE(MIN(CASE WHEN submitted=0 THEN sequence END)-1,MAX(sequence),0) AS submitted,
    COALESCE(MIN(CASE WHEN acknowledged=0 THEN sequence END)-1,MAX(sequence),0) AS acknowledged
    FROM agentkernel_terminal_deliveries WHERE address=?`);
  const advance = db.prepare("UPDATE agentkernel_terminals SET through=through+1 WHERE address=? RETURNING through");
  const append = db.prepare("INSERT INTO agentkernel_terminal_frames VALUES (?,?,?,?)");
  const prune = db.prepare("DELETE FROM agentkernel_terminal_frames WHERE address=? AND offset<=?");
  const last = db.prepare("SELECT MAX(generation) AS generation,MAX(occupied) AS busy FROM agentkernel_terminals WHERE slot=?");

  /** @param {TerminalAccess["permissions"][number]} permission */
  function access(permission) {
    const auth = current();
    if (auth?.authorized !== true || canonical(auth.terminal) !== key ||
        !Array.isArray(auth.permissions) || !auth.permissions.includes(permission)) fail("denied");
    id(auth.actor);
    id(auth.connection);
    count(auth.lease);
    count(auth.sizeVersion);
    return { holder: canonical([auth.actor, auth.connection]), lease: auth.lease, size: auth.sizeVersion };
  }

  /** @param {ReturnType<typeof access>} who @param {boolean} [advanceLease] */
  function verify(who, advanceLease = false) {
    const row = read.get(key);
    if (!row) fail("missing");
    if (Number(row.lease) > who.lease || Number(row.size) > who.size ||
        row.lease === who.lease && row.holder !== who.holder) fail("stale");
    if (advanceLease && (row.lease !== who.lease || row.size !== who.size)) {
      db.prepare("UPDATE agentkernel_terminals SET holder=?,lease=?,size=? WHERE address=?")
        .run(who.holder, who.lease, who.size, key);
    }
    return row;
  }

  /** @param {"queued" | "progress" | "result"} kind @param {unknown} value */
  function record(kind, value) {
    const position = advance.get(key)?.through;
    if (typeof position !== "number") fail("missing");
    append.run(key, position, kind, canonical(value));
    if (position > retain) prune.run(key, position - retain);
  }

  /** @param {TerminalCursor} [after] @param {string} [view] @returns {TerminalHistory} */
  function history(after, view) {
    if (db.isTransaction) fail("uncommitted");
    return transaction(db, () => {
      const who = access("read");
      if (view !== undefined && canonical(who) !== view) fail("stale");
      const row = verify(who);
      const through = Number(row.through);
      const first = Number(db.prepare("SELECT MIN(offset) AS first FROM agentkernel_terminal_frames WHERE address=?")
        .get(key)?.first ?? through + 1);
      if (after && (after.terminal !== key || after.sizeVersion !== who.size)) fail("stale");
      const offset = after?.through ?? first - 1;
      if (!Number.isSafeInteger(offset) || offset < first - 1 || offset > through) fail("gap");
      const frames = db.prepare("SELECT offset,kind,value FROM agentkernel_terminal_frames WHERE address=? AND offset>? ORDER BY offset")
        .all(key, String(offset));
      if (frames.length !== through - offset) fail("gap");
      const mark = deliveryHead.get(key);
      if (!mark) fail("missing");
      return {
        input: { reservedThrough: Math.max(priorPosition, Number(mark.reserved)), submittedThrough: Number(mark.submitted),
          acknowledgedThrough: Number(mark.acknowledged) },
        cursor: { terminal: key, through, sizeVersion: who.size }, first,
        entries: frames.map(frame => ({ offset: Number(frame.offset),
          kind: /** @type {"queued" | "progress" | "result"} */ (frame.kind), value: JSON.parse(String(frame.value)) })),
        receipt: row.receipt === null ? null : JSON.parse(String(row.receipt))
      };
    });
  }

  /** @type {((input: unknown, reserve: () => boolean) => void) | undefined} */
  let write;
  /** @type {ProcessBinding | undefined} */
  let binding;
  /** @type {Promise<ProcessReceipt> | undefined} */
  let running;
  let released = false;
  const session = createProcessSession({
    id: sessionId, command: execPath, args: ["--", worker], cwd, timeoutMs, transport: "terminal",
    interactive: {
      authorize() {
        const who = access(binding ? "input" : "start");
        const row = verify(who);
        return row.receipt === null && !released &&
          row.holder === who.holder && row.lease === who.lease && row.size === who.size;
      },
      attach(identity, send) {
        binding = identity;
        write = send;
      }
    }
  });

  async function execute() {
    /** @type {unknown} */
    let result;
    try {
      result = await session.run(JSON.parse(initial), { scope, sessionId, taskId, rootTaskId, attemptId, grant,
        notes: [], signal: new AbortController().signal,
        progress: value => transaction(db, () => {
          if (value && typeof value === "object" && "received" in value && "id" in value) {
            const { received, id: message } = value;
            if (typeof received !== "number" || !Number.isSafeInteger(received) || typeof message !== "string" ||
                Number(acknowledge.run(key, received, canonical(message)).changes) !== 1) fail("conflict");
          }
          record("progress", value);
        }) });
    } catch {
      // Only the launcher's bound receipt can distinguish failure from an unknown outcome.
    } finally {
      write = undefined;
    }
    const receipt = session.inspect(grant);
    if (!receipt || receipt.status === "running") fail("uncertain");
    if (db.isTransaction) fail("uncommitted");
    transaction(db, () => {
      if (receipt.status === "succeeded") record("result", result);
      db.prepare("UPDATE agentkernel_terminals SET receipt=?,occupied=? WHERE address=?")
        .run(canonical(receipt), receipt.status === "unknown" ? 1 : 0, key);
    });
    return receipt;
  }

  /** @param {string} view @param {TerminalInput} input @returns {"queued" | "duplicate"} */
  function send(view, { id: message, sequence, choice }) {
    if (db.isTransaction) fail("uncommitted");
    if (!binding || !write || released) fail("closed");
    const who = access("input");
    if (canonical(who) !== view) fail("stale");
    if (!choices.includes(choice)) fail("denied");
    id(message);
    count(sequence, 4096);
    const next = { id: message, sequence, choice };
    if (new TextEncoder().encode(canonical({ binding, input: next }) + "\n").byteLength > 4095) fail("invalid");
    const before = inputs.read(source);
    if (typeof before !== "number" || sequence > before + 1) fail("gap");
    let reserved = false;
    try {
      write(next, () => {
        reserved = transaction(db, () => {
          const row = verify(who);
          if (row.holder !== who.holder || row.lease !== who.lease || row.size !== who.size || row.receipt !== null) fail("stale");
          const mark = deliveryHead.get(key);
          if (mark?.submitted !== before || mark.reserved !== before) fail("uncertain");
          const committed = inputs.commit({ kind: "item", id: message, sequence, value: choice },
            { ...source, expected: before }, () => {
              reserve.run(key, sequence, canonical(message));
              return true;
            });
          if (committed.outcome === "duplicate") return false;
          if (committed.outcome !== "applied" || committed.applied !== 1) fail("conflict");
          return true;
        });
        return reserved;
      });
      if (!reserved) return "duplicate";
      transaction(db, () => {
        if (Number(submitted.run(key, sequence).changes) !== 1) fail("missing");
        record("queued", next);
      });
      return "queued";
    } catch (error) {
      if (reserved) fail("uncertain");
      throw error;
    }
  }

  return {
    async start() {
      if (db.isTransaction) fail("uncommitted");
      if (released) fail("closed");
      transaction(db, () => {
        const who = access("start");
        const prior = last.get(slot);
        const instanceKey = canonical([scope, workspace, instance]);
        const attemptKey = canonical([scope, attemptId]);
        const grantKey = canonical([scope, grant]);
        if (prior?.busy || Number(prior?.generation ?? 0) >= generation ||
            db.prepare("SELECT 1 FROM agentkernel_terminals WHERE instance=? OR attempt=? OR permit=?")
              .get(instanceKey, attemptKey, grantKey)) fail("conflict");
        const occupied = db.prepare("SELECT COUNT(*) AS count FROM agentkernel_terminals WHERE area=? AND occupied=1")
          .get(area)?.count;
        if (typeof occupied !== "number" || occupied >= capacity) fail("capacity");
        db.prepare(`INSERT INTO agentkernel_terminals
          (address,area,slot,generation,instance,attempt,permit,holder,lease,size) VALUES (?,?,?,?,?,?,?,?,?,?)`)
          .run(key, area, slot, generation, instanceKey, attemptKey, grantKey, who.holder, who.lease, who.size);
      });
      running = execute();
      return running;
    },
    attach() {
      if (db.isTransaction) fail("uncommitted");
      if (released || !write) fail("closed");
      const view = transaction(db, () => {
        const who = access("read");
        if (verify(who, true).receipt !== null) fail("closed");
        return canonical(who);
      });
      let detached = false;
      return {
        history(after) {
          if (detached) fail("closed");
          return history(after, view);
        },
        send(input) {
          if (detached) fail("closed");
          return send(view, input);
        },
        detach() { detached = true; }
      };
    },
    history: after => history(after),
    async release() {
      if (db.isTransaction) fail("uncommitted");
      if (!released) {
        const who = access("release");
        if (running) verify(who);
        released = true;
        await session.close();
      }
      await running;
    }
  };
}
