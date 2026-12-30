/** @import { PostgresClient, PostgresOptions, PostgresStore } from "../agentkernel/postgres.js" */
/** @import { Domain, DomainEvent, Facts } from "../agentkernel/domain.js" */
import { canClaim, createDomain } from "../core/domain.js";
import { id } from "../core/graph.js";
import { canonical, decodeEvent } from "../core/wire.js";
import { decideWithLate, lateKey, readLate } from "./late.js";

const attached = new WeakSet();

/** @param {Domain} domain */
function held(domain) {
  return domain.graph.attempts.filter(a => a.grant).length;
}

/** @param {string} key */
function storageKey(key) {
  id(key);
  if (key.includes("\0") || /[\ud800-\udfff]/u.test(key)) throw new TypeError("Invalid PostgreSQL key");
  return key;
}

/** @param {PostgresClient} client @param {string} scope @param {PostgresOptions} [options]
 * @returns {Promise<PostgresStore>} */
export async function openPostgres(client, scope, options) {
  const initial = createDomain(storageKey(scope));
  const pool = options?.pool;
  const poolId = pool === undefined ? "" : storageKey(pool.id);
  const limit = pool?.capacity ?? 0;
  if (pool !== undefined && (!Number.isSafeInteger(pool.capacity) || pool.capacity < 0)) {
    throw new TypeError("Invalid pool capacity");
  }
  const query = client.query.bind(client);
  if (attached.has(client)) throw new Error("Client already in use");
  attached.add(client);
  let closed = false;
  let broken = false;
  let tail = Promise.resolve();

  /** @template T @param {() => Promise<T>} operation */
  async function atomic(operation) {
    if (broken) throw new Error("Discard the disconnected PostgreSQL client");
    await query("BEGIN");
    try {
      const result = await operation();
      await query("COMMIT");
      return result;
    } catch (error) {
      try {
        await query("ROLLBACK");
      } catch {
        broken = true;
      }
      throw error;
    }
  }

  /** @template T @param {() => Promise<T>} operation */
  function run(operation) {
    if (closed) return Promise.reject(new Error("Closed store"));
    const result = tail.then(() => atomic(operation));
    tail = result.then(() => {}, () => {});
    return result;
  }

  /** @param {boolean} lock @returns {Promise<Domain>} */
  async function load(lock) {
    const { rows: [row] } = await query(
      "SELECT pool, revision, data FROM agentkernel_pg_domains WHERE scope = $1" +
      (lock ? " FOR UPDATE" : ""), [scope]);
    if (!row || typeof row.data !== "string") throw new Error("Missing domain");
    if (row.pool !== poolId) throw new Error("Scope already bound to another pool");
    const saved = JSON.parse(row.data);
    const state = saved?.domain;
    if (saved?.format !== 1 || state?.schema !== 2 || state.graph?.schema !== 1 ||
        state.graph.scope !== scope || !Number.isSafeInteger(state.graph.revision) ||
        state.graph.revision < 0 || Number(row.revision) !== state.graph.revision) {
      throw new Error("Incompatible storage or domain");
    }
    return state;
  }

  try {
    // A fresh transaction has no transaction ID yet. A savepoint still detects it.
    let idle = false;
    try {
      await query("SAVEPOINT ak_probe");
    } catch (error) {
      if (!error || typeof error !== "object" || !("code" in error) || error.code !== "25P01") throw error;
      idle = true;
    }
    if (!idle) {
      await query("RELEASE SAVEPOINT ak_probe");
      throw new Error("A dedicated idle PostgreSQL session is required");
    }
    await atomic(async () => {
      // PostgreSQL can race catalog insertion even with CREATE TABLE IF NOT EXISTS.
      await query("SELECT pg_advisory_xact_lock(1738911771, 2)");
      await query(`CREATE TABLE IF NOT EXISTS agentkernel_pg_pools (
        id text PRIMARY KEY, capacity bigint NOT NULL CHECK (capacity >= 0),
        occupied bigint NOT NULL DEFAULT 0 CHECK (occupied BETWEEN 0 AND capacity)
      )`);
      await query(`CREATE TABLE IF NOT EXISTS agentkernel_pg_domains (
        scope text PRIMARY KEY, pool text NOT NULL, revision bigint NOT NULL, data text NOT NULL
      )`);
      await query(`CREATE TABLE IF NOT EXISTS agentkernel_pg_journal (
        scope text NOT NULL, revision bigint NOT NULL, entry text NOT NULL, PRIMARY KEY(scope, revision)
      )`);
      await query(`CREATE TABLE IF NOT EXISTS agentkernel_pg_late (
        scope text NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY, entry text NOT NULL,
        command_key text, PRIMARY KEY(scope, seq)
      )`);
      const column = await query(`SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = 'agentkernel_pg_late'::regclass AND attname = 'command_key' AND NOT attisdropped`);
      if (!column.rows.length) await query("ALTER TABLE agentkernel_pg_late ADD COLUMN command_key text");
      await query("CREATE INDEX IF NOT EXISTS agentkernel_pg_command ON agentkernel_pg_late USING hash(command_key)");
      await query(`CREATE INDEX IF NOT EXISTS agentkernel_pg_legacy ON agentkernel_pg_late(scope)
        WHERE command_key IS NULL`);
      if (poolId) {
        await query("INSERT INTO agentkernel_pg_pools(id, capacity) VALUES ($1, $2) ON CONFLICT DO NOTHING",
          [poolId, limit]);
        const { rows: [row] } = await query("SELECT capacity FROM agentkernel_pg_pools WHERE id = $1", [poolId]);
        if (Number(row?.capacity) !== limit) throw new Error("Pool capacity mismatch");
      }
      await query(`INSERT INTO agentkernel_pg_domains(scope, pool, revision, data)
        VALUES ($1, $2, 0, $3) ON CONFLICT DO NOTHING`, [scope, poolId, JSON.stringify({ format: 1, domain: initial })]);
      await load(false);
      const legacy = await query(`SELECT seq, entry FROM agentkernel_pg_late
        WHERE scope = $1 AND command_key IS NULL`, [scope]);
      for (const row of legacy.rows) {
        const prior = readLate(scope, row.entry);
        await query("UPDATE agentkernel_pg_late SET command_key = $3 WHERE scope = $1 AND seq = $2",
          [scope, String(row.seq), lateKey(prior.event, prior.namespace)]);
      }
    });
  } catch (error) {
    attached.delete(client);
    throw error;
  }

  /** @param {Domain} state @param {number} previous @param {number} delta @param {unknown} entry */
  async function save(state, previous, delta, entry) {
    if (poolId && delta) {
      const updated = await query(`UPDATE agentkernel_pg_pools SET occupied = occupied + $2::bigint
        WHERE id = $1 AND capacity = $3 AND occupied + $2::bigint BETWEEN 0 AND capacity RETURNING occupied`,
      [poolId, delta, limit]);
      if (updated.rows.length !== 1) throw new Error("Invalid pool reservation");
    }
    const revision = state.graph.revision;
    if (revision <= previous || !Number.isSafeInteger(revision)) throw new Error("Invalid revision");
    const stored = await query(`UPDATE agentkernel_pg_domains SET revision = $2, data = $3
      WHERE scope = $1 AND revision = $4 AND pool = $5 RETURNING revision`,
    [scope, revision, JSON.stringify({ format: 1, domain: state }), previous, poolId]);
    if (stored.rows.length !== 1) throw Object.assign(new Error("Revision conflict"), { code: "conflict" });
    await query("INSERT INTO agentkernel_pg_journal(scope, revision, entry) VALUES ($1, $2, $3)",
      [scope, revision, canonical(entry)]);
  }

  /** @param {Domain} state @param {DomainEvent} event @param {Facts} facts @param {number} [expected] */
  async function transition(state, event, facts, expected) {
    const occupied = held(state);
    if (poolId && event.fact.kind === "tick") {
      const { rows: [pool] } = await query(
        "SELECT occupied FROM agentkernel_pg_pools WHERE id = $1 AND capacity = $2 FOR UPDATE", [poolId, limit]);
      const used = Number(pool?.occupied);
      if (!Number.isSafeInteger(used) || used < occupied || used > limit) throw new Error("Invalid pool occupancy");
      if (!Number.isSafeInteger(facts.capacity) || facts.capacity < 0) throw new RangeError("Invalid capacity");
      facts = { ...facts, capacity: Math.min(facts.capacity, limit - used + occupied) };
    }
    const key = lateKey(event, facts.namespace);
    const { rows } = await query(`SELECT entry FROM agentkernel_pg_late
      WHERE scope = $1 AND (command_key = $2 OR command_key IS NULL) ORDER BY seq`, [scope, key]);
    const { decision, late } = decideWithLate(state, event, facts, rows);
    if (decision.outcome === "applied") {
      if (expected !== undefined && expected !== decision.expectedRevision) {
        throw Object.assign(new Error("Revision conflict"), { code: "conflict" });
      }
      await save(decision.next, decision.expectedRevision, held(decision.next) - occupied,
        { event, namespace: facts.namespace, instance: facts.instance });
    } else if (late !== undefined) {
      await query("INSERT INTO agentkernel_pg_late(scope, command_key, entry) VALUES ($1, $2, $3)",
        [scope, key, late]);
    }
    return decision;
  }

  /** @param {Facts} facts @param {boolean} [lock] */
  async function asHost(facts, lock = false) {
    const state = await load(lock);
    if (facts.authorized !== true || facts.principal !== "@host" || facts.mode !== "L2" ||
        facts.generation !== state.generation || (facts.roster && facts.roster.scope !== scope)) {
      throw new Error("Host authority required");
    }
    return state;
  }

  return {
    read: () => run(() => load(false)),
    async apply(command, authority, expected) {
      const event = decodeEvent(command);
      const facts = structuredClone(authority);
      return run(async () => transition(await load(true), event, facts, expected));
    },
    claim(actionId, authority) {
      const facts = structuredClone(authority);
      return run(async () => {
        const state = await load(true);
        const action = state.graph.pending.find(a => a.id === actionId);
        if (!action || !canClaim(state, action, facts)) return;
        const previous = state.graph.revision++;
        action.state = "inflight";
        await save(state, previous, 0, { claim: actionId, instance: facts.instance });
        return action;
      });
    },
    recover(authority) {
      const facts = structuredClone(authority);
      return run(async () => {
        const current = await asHost(facts, true);
        let state = current;
        for (const action of current.graph.pending) {
          if (action.state !== "inflight" || action.intent.kind === "inspect") continue;
          const recovered = await transition(state, {
            schema: 2, scope, actor: "@host", id: canonical([action.id, current.graph.revision]),
            fact: { kind: "receipt", action: action.id, evidence: "unknown",
              ...(action.sendGeneration !== undefined && { sendGeneration: action.sendGeneration }) },
          }, { ...facts, namespace: "agentkernel.recovery" });
          state = recovered.next;
        }
        return state;
      });
    },
    unresolved(authority) {
      const facts = structuredClone(authority);
      return run(async () => (await asHost(facts)).graph.pending
        .filter(a => a.state === "unknown" && a.intent.kind !== "inspect")
        .map(a => ({ action: a.id, target: a.intent.target, ...(a.guard && { task: a.guard.task }),
          reason: /** @type {const} */ ("unknown"), next: /** @type {const} */ ("reconcile") })));
    },
    history(authority) {
      const facts = structuredClone(authority);
      return run(async () => {
        await asHost(facts);
        const { rows } = await query("SELECT entry FROM agentkernel_pg_late WHERE scope = $1 ORDER BY seq", [scope]);
        return rows.map(row => readLate(scope, row.entry));
      });
    },
    async close() {
      if (closed) return tail;
      closed = true;
      await tail;
      attached.delete(client);
    },
  };
}
