/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { Allocator, AllocationCycle, AllocationGrant, AllocationIdentity, AllocationReceipt, AllocationRequest, AllocationState, AllocationStep } from "../agentkernel/allocation.js" */
/** @import { WorkPool, SelectionCursor } from "../agentkernel/selection.js" */
import { DatabaseSync } from "node:sqlite";
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { selectWork } from "../core/selection.js";
import { checkJournal } from "./migration.js";
import { transaction } from "./transaction.js";

/** @typedef {{ serial: number, version: number, nowMs: number, pools: readonly WorkPool[], cursor?: SelectionCursor,
 *   parked?: { grant: string, child: string }[] }} Head */
/** @typedef {AllocationState["held"][number]} Held */
const queueLimit = 10_000;

/** @param {string} value */
function key(value) {
  id(value);
  if (value.includes("\0") || /[\ud800-\udfff]/u.test(value)) throw new TypeError("Invalid allocator key");
  return value;
}

/** @param {number} value @param {number} [min] */
function integer(value, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError("Invalid allocator quantity");
  return value;
}

/** @param {AllocationRequest} request @param {AllocationIdentity} identity */
function permitted(request, identity) {
  return identity?.authorized === true && identity.scope === request.scope &&
    identity.holder === request.holder && identity.instance === request.instance;
}

/** @param {AllocationState["queued"]} queued @param {readonly Held[]} held @param {readonly WorkPool[]} pools */
function parkedConstraints(queued, held, pools) {
  /** @type {Map<string, { pool: string; code: string }>} */
  const blocked = new Map();
  if (!held.some(entry => entry.parkedFor)) return blocked;
  const requests = new Map(queued.map(row => [row.id, row]));
  const edges = new Map(held.map(entry => [entry.grant.request.id, entry.parkedFor]));
  /** @type {Map<string, string>} */
  const resolved = new Map();
  /** @param {string} start */
  function pendingDescendant(start) {
    const path = new Set();
    let current = start;
    for (;;) {
      if (path.has(current)) throw new Error("Cyclic allocator waiting edge");
      path.add(current);
      const next = resolved.get(current) ?? edges.get(current);
      if (!next) break;
      current = next;
    }
    for (const node of path) if (node !== current) resolved.set(node, current);
    return requests.get(current);
  }
  const limits = new Map(pools.map(p => [p.id, p.capacity]));
  /** @type {Map<string, number>} */
  const retained = new Map();
  /** @type {Map<string, { child: AllocationRequest; resident: AllocationRequest["needs"] }>} */
  const parents = new Map();
  for (const { grant, parkedFor } of held) {
    const child = parkedFor && pendingDescendant(parkedFor);
    if (!child) continue;
    const resident = grant.request.needs.filter(n => n.pool !== grant.request.turnPool);
    parents.set(grant.id, { child, resident });
    for (const { pool, units } of resident) retained.set(pool, (retained.get(pool) ?? 0) + units);
  }

  /** @param {AllocationRequest} request */
  function needsRelease(request) {
    for (const { pool, units } of request.needs) {
      const capacity = limits.get(pool);
      if (capacity != null && units <= capacity && units > capacity - (retained.get(pool) ?? 0)) return pool;
    }
  }
  // A queued writer that needs a parked parent's lock cannot reserve its child's turn.
  for (const row of queued) {
    const pool = needsRelease(row);
    if (pool) blocked.set(row.id, { code: "capacity", pool });
  }
  // Remove parents that could finish without another parked owner releasing.
  let size;
  do {
    size = parents.size;
    for (const [grant, { child, resident }] of parents) {
      if (needsRelease(child)) continue;
      parents.delete(grant);
      for (const { pool, units } of resident) retained.set(pool, (retained.get(pool) ?? 0) - units);
    }
  } while (size !== parents.size);
  for (const { child } of parents.values()) {
    const pool = needsRelease(child);
    if (pool) blocked.set(child.id, { code: "deadlock", pool });
  }
  return blocked;
}

/** @param {Connection} db */
function install(db) {
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_allocators (
    authority TEXT PRIMARY KEY, revision INTEGER NOT NULL, head TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_requests (
    authority TEXT NOT NULL, id TEXT NOT NULL, holder TEXT NOT NULL, position INTEGER NOT NULL,
    request TEXT NOT NULL, grant TEXT, phase TEXT NOT NULL
      CHECK(phase IN ('queued','reserved','inflight','unknown','running','closed')),
    PRIMARY KEY(authority, id)
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS agentkernel_holders ON agentkernel_requests(authority, holder)
    WHERE phase <> 'closed';
  CREATE INDEX IF NOT EXISTS agentkernel_pending_requests ON agentkernel_requests(authority, position)
    WHERE phase <> 'closed';
  CREATE INDEX IF NOT EXISTS agentkernel_queue_size ON agentkernel_requests(authority)
    WHERE phase = 'queued';
  CREATE TABLE IF NOT EXISTS agentkernel_cycles (
    authority TEXT NOT NULL, id TEXT NOT NULL, config TEXT NOT NULL, receipt TEXT NOT NULL,
    PRIMARY KEY(authority, id)
  ) STRICT`);
}

/** @param {string | Connection} source @param {string} authority @returns {Allocator} */
export function openAllocator(source, authority) {
  key(authority);
  const owned = typeof source === "string";
  const db = owned ? new DatabaseSync(source) : source;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    if (owned && db instanceof DatabaseSync) db.close();
  }
  try {
    if (owned) db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
    install(db);
    db.prepare("INSERT OR IGNORE INTO agentkernel_allocators VALUES (?,0,?)")
      .run(authority, canonical({ serial: 0, version: 0, nowMs: 0, pools: [] }));
  } catch (error) {
    close();
    throw error;
  }

  const load = db.prepare("SELECT revision, head FROM agentkernel_allocators WHERE authority=?");
  const save = db.prepare("UPDATE agentkernel_allocators SET revision=revision+1, head=? WHERE authority=? AND revision=?");
  const find = db.prepare("SELECT * FROM agentkernel_requests WHERE authority=? AND id=?");
  const active = db.prepare("SELECT * FROM agentkernel_requests WHERE authority=? AND phase <> 'closed' ORDER BY position");
  const full = db.prepare(`SELECT 1 FROM agentkernel_requests
    WHERE authority=? AND phase='queued' LIMIT 1 OFFSET ${queueLimit - 1}`);
  const change = db.prepare("UPDATE agentkernel_requests SET phase=? WHERE authority=? AND id=?");
  const cycles = db.prepare("SELECT config, receipt FROM agentkernel_cycles WHERE authority=? AND id=?");
  const refused = new Error("Host refused reservation");

  function current() {
    if (closed) throw new Error("Closed allocator");
    const row = load.get(authority);
    if (typeof row?.head !== "string" || typeof row.revision !== "number") throw new Error("Missing allocator");
    /** @type {Head} */
    const head = JSON.parse(row.head);
    return { head, revision: row.revision };
  }

  /** @template T @param {(head: Head) => T} operation */
  function write(operation) {
    return transaction(db, () => {
      const { head, revision } = current();
      const result = operation(head);
      const updated = save.run(canonical(head), authority, revision);
      if (Number(updated.changes) !== 1) throw new Error("Nested allocator write");
      return result;
    });
  }

  /** @param {Head} head @returns {AllocationState} */
  function snapshot(head) {
    const queued = [];
    /** @type {Held[]} */
    const held = [];
    const parked = new Map(head.parked?.map(item => [item.grant, item.child]));
    const pools = new Map(head.pools.map(pool => [pool.id, { ...pool }]));
    for (const row of active.all(authority)) {
      if (row.phase === "queued") {
        queued.push({ ...JSON.parse(String(row.request)), order: row.position });
        continue;
      }
      /** @type {AllocationGrant} */
      const grant = JSON.parse(String(row.grant));
      const parkedFor = parked.get(grant.id);
      held.push({ grant, phase: /** @type {Held["phase"]} */ (row.phase), ...(parkedFor && { parkedFor }) });
      for (const { pool, units } of grant.request.needs) {
        if (parkedFor && pool === grant.request.turnPool) continue;
        const entry = pools.get(pool);
        if (!entry) throw new Error("Missing occupied pool");
        entry.used = integer(entry.used + units);
      }
    }
    return { version: head.version, cursor: head.cursor, queued, held, pools: [...pools.values()] };
  }

  /** @param {AllocationCycle} cycle @param {number} nowMs @param {Parameters<Allocator["step"]>[2]} [accept]
   * @param {Parameters<Allocator["step"]>[3]} [blocked] @returns {AllocationStep} */
  function step(cycle, nowMs, accept, blocked = []) {
    const config = canonical(cycle);
    const { id, budget, leaseMs, policy, agingMs, requested } = cycle;
    key(id);
    integer(budget, 1);
    integer(leaseMs, 1);
    integer(nowMs);
    if (accept !== undefined && (typeof accept !== "function" ||
        Object.prototype.toString.call(accept) !== "[object Function]")) throw new TypeError("Expected a synchronous check");
    /** @param {Head} head @returns {AllocationStep} */
    function reserve(head) {
      const stored = cycles.get(authority, id);
      if (stored && stored.config !== config) throw new Error("Cycle conflict");
      /** @type {AllocationReceipt} */
      let receipt = stored ? JSON.parse(String(stored.receipt)) : { watermark: head.serial, grants: [], closed: false };
      if (receipt.closed) return { status: "replay", receipt, reasons: [] };
      head.nowMs = integer(nowMs, head.nowMs);
      const { queued, pools, held } = snapshot(head);
      const restrictions = new Map(blocked.map(row => [key(row.id), key(row.code)]));
      const conflicts = parkedConstraints(queued, held, pools);
      const candidates = queued.map(row => {
        const reason = restrictions.get(row.id) ?? row.blocked ?? conflicts.get(row.id)?.code;
        return { ...row, ...(reason && { blocked: reason }), ...(row.order > receipt.watermark && { deferred: true }) };
      });
      const { selected, cursor, reasons: obstacles } = selectWork(candidates, pools,
        { nowMs, policy, agingMs, requested, cursor: head.cursor });
      const reasons = obstacles.map(reason => {
        const conflict = conflicts.get(reason.id);
        return conflict?.code === reason.code ? { ...reason, pool: conflict.pool } : reason;
      });
      /** @type {AllocationGrant | undefined} */
      let grant;
      let veto = false;
      if (selected !== undefined) {
        const row = find.get(authority, selected);
        if (row?.phase !== "queued" || typeof row.request !== "string") throw new Error("Missing selected work");
        /** @type {AllocationRequest} */
        const request = JSON.parse(row.request);
        for (const need of request.needs) {
          const pool = pools.find(p => p.id === need.pool);
          if (!pool) throw new Error("Missing pool");
          integer(pool.used + need.units);
        }
        const nonce = db.prepare("SELECT lower(hex(randomblob(16))) AS id").get()?.id;
        if (typeof nonce !== "string") throw new Error("Missing grant id");
        const proposal = { id: nonce, request,
          expiresAtMs: Math.min(request.expiresAtMs ?? Infinity, integer(nowMs + leaseMs)) };
        if (accept) {
          try {
            transaction(db, () => {
              const result = accept(structuredClone(proposal));
              if (result === false) throw refused;
              if (result !== true) throw new TypeError("Expected a boolean reservation check");
            });
          } catch (error) {
            if (error !== refused) throw error;
            veto = true;
          }
        }
        if (!veto) {
          grant = proposal;
          db.prepare("UPDATE agentkernel_requests SET phase='reserved', grant=? WHERE authority=? AND id=?")
            .run(canonical(grant), authority, selected);
          head.cursor = cursor;
          receipt = { ...receipt, grants: [...receipt.grants, grant], closed: receipt.grants.length + 1 >= budget };
        }
      } else receipt = { ...receipt, closed: true };
      db.prepare(`INSERT INTO agentkernel_cycles VALUES (?,?,?,?)
        ON CONFLICT(authority, id) DO UPDATE SET receipt=excluded.receipt`).run(authority, id, config, canonical(receipt));
      if (grant) return { status: "reserved", receipt, grant, reasons };
      return { status: veto ? "refused" : "idle", receipt, reasons };
    }
    return write(reserve);
  }

  return {
    close, step,
    read: () => transaction(db, () => snapshot(current().head)),
    configure(version, pools) {
      integer(version, 1);
      const input = canonical(pools);
      selectWork([], pools, { nowMs: 0 });
      write(head => {
        if (version < head.version || version === head.version && input !== canonical(head.pools)) {
          throw new Error("Pool revision conflict");
        }
        head.version = version;
        head.pools = pools;
        snapshot(head);
      });
    },
    enqueue(request) {
      const input = canonical(request);
      const holder = canonical([key(request.scope), key(request.holder)]);
      key(request.instance);
      key(request.id);
      if ("order" in request || "deferred" in request || !request.needs.length) throw new TypeError("Invalid resource request");
      if (request.turnPool !== undefined && !request.needs.some(n => n.pool === request.turnPool && n.units === 1)) {
        throw new TypeError("Expected a single requested turn");
      }
      return write(head => {
        const prior = find.get(authority, request.id);
        if (prior) {
          if (prior.request !== input) throw new Error("Request conflict");
          return integer(Number(prior.position), 1);
        }
        if (full.get(authority)) throw Object.assign(new RangeError("Allocation queue full"),
          { code: "queue_full", limit: queueLimit });
        const order = integer(head.serial + 1);
        selectWork([{ ...request, order }], head.pools, { nowMs: request.enqueuedAtMs });
        db.prepare("INSERT INTO agentkernel_requests VALUES (?,?,?,?,?,NULL,'queued')")
          .run(authority, request.id, holder, order, input);
        head.serial = order;
        return order;
      });
    },
    cancel(requestId, identity) {
      return write(() => {
        const row = find.get(authority, key(requestId));
        if (row?.phase !== "queued" || !permitted(JSON.parse(String(row.request)), identity)) return false;
        change.run("closed", authority, requestId);
        return true;
      });
    },
    claim(grant, nowMs, identity) {
      if (db.isTransaction) throw new Error("Cannot claim before the outermost commit");
      if (!permitted(grant.request, identity)) return false;
      return write(head => {
        const row = find.get(authority, key(grant.request.id));
        if (row?.phase !== "reserved" || row.grant !== canonical(grant)) return false;
        head.nowMs = integer(nowMs, head.nowMs);
        if (nowMs >= grant.expiresAtMs) return false;
        const { pools } = snapshot(head);
        for (const { pool } of grant.request.needs) {
          const current = pools.find(item => item.id === pool);
          if (!current || current.paused || current.capacity !== null && current.used > current.capacity) return false;
        }
        change.run("inflight", authority, grant.request.id);
        return true;
      });
    },
    park(grant, wait, identity) {
      if (!permitted(grant.request, identity) || !grant.request.turnPool || wait.turnReleased !== true ||
          grant.request.scope !== wait.child.scope) return false;
      return write(head => {
        const parent = find.get(authority, key(grant.request.id));
        const child = find.get(authority, key(wait.child.id));
        if (parent?.phase !== "running" || parent.grant !== canonical(grant) ||
            child?.phase !== "queued" || child.request !== canonical(wait.child) ||
            head.parked?.some(p => p.grant === grant.id)) return false;
        (head.parked ??= []).push({ grant: grant.id, child: wait.child.id });
        return true;
      });
    },
    observe(grant, evidence, identity) {
      if (!permitted(grant.request, identity)) return false;
      return write(head => {
        const row = find.get(authority, key(grant.request.id));
        if (!row || row.grant !== canonical(grant) || row.phase === "closed") return false;
        if (evidence === "not-started") {
          if (row.phase === "running") return false;
        } else if (row.phase === "reserved" || row.phase === evidence) return false;
        else if (evidence === "unknown" && row.phase === "running") return false;
        else if (!["running", "unknown", "exited"].includes(evidence)) throw new TypeError("Invalid allocation evidence");
        if (evidence === "exited" && head.parked) head.parked = head.parked.filter(p => p.grant !== grant.id);
        change.run(evidence === "running" || evidence === "unknown" ? evidence : "closed", authority, grant.request.id);
        return true;
      });
    },
  };
}
