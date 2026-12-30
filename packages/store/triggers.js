/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { TriggerDefinition, TriggerDelivery, TriggerOccurrence, TriggerStore, TriggerStatus, TriggerOptions } from "../agentkernel/triggers.js" */
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { checkJournal } from "./migration.js";
import { transaction } from "./transaction.js";

/** @typedef {Extract<TriggerDefinition, { kind: "calendar" }>} Calendar */
/** @typedef {{ -readonly [K in keyof TriggerStatus]: TriggerStatus[K] }} State */
const dayMs = 86_400_000;
const rejected = new Error("Trigger declined");

/** @param {number} n @param {number} [min] @param {number} [max] */
function integer(n, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new RangeError("Invalid trigger quantity");
  return n;
}

/** @param {object} value @param {string} fields */
function fields(value, fields) {
  const names = fields.split(" ");
  if (Object.keys(value).some(k => !names.includes(k))) throw new TypeError("Unknown trigger field");
}

/** @param {Calendar} calendar */
function dates(calendar) {
  const { timeZone, hour, minute, weekdays } = calendar;
  id(timeZone);
  integer(hour, 0, 23);
  integer(minute, 0, 59);
  if (weekdays !== undefined) {
    if (!Array.isArray(weekdays) || !weekdays.length || new Set(weekdays).size !== weekdays.length) {
      throw new TypeError("Expected distinct weekdays");
    }
    for (const n of weekdays) integer(n, 1, 7);
  }
  const format = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric",
    month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });

  /** @param {number} time */
  function local(time) {
    const parts = Object.fromEntries(format.formatToParts(time).map(p => [p.type, Number(p.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  }

  /** @param {number} from */
  function next(from) {
    let date = Math.floor(local(from) / dayMs) * dayMs;
    for (;; date += dayMs) {
      if (!Number.isFinite(new Date(date).getTime())) throw new RangeError("Calendar exhausted");
      if (weekdays && !weekdays.includes(new Date(date).getUTCDay() || 7)) continue;
      const target = date + (hour * 60 + minute) * 60_000;
      // Round-trip both offsets. A gap has no matching instant and a fold uses the first match.
      let earliest = Infinity;
      for (const sample of [target - dayMs, target, target + dayMs]) {
        const instant = target - (local(sample) - sample);
        if (local(instant) === target) earliest = Math.min(earliest, instant);
      }
      if (Number.isFinite(earliest) && earliest >= from) return earliest;
    }
  }
  return next;
}

/** @param {TriggerDefinition} def */
function firstTime(def) {
  id(def.id);
  id(def.version);
  const common = "kind id version";
  switch (def.kind) {
    case "manual": case "webhook": case "issue": case "pull_request": case "comment": case "chat":
      fields(def, common + " source quietMs");
      id(def.source);
      if (def.quietMs !== undefined) integer(def.quietMs);
      return null;
    case "signal":
      fields(def, common + " source wait");
      id(def.source);
      id(def.wait);
      return null;
    case "once":
      fields(def, common + " atMs");
      return integer(def.atMs);
    case "calendar": case "heartbeat": case "interval": break;
    default: throw new TypeError("Unknown trigger kind");
  }
  if (!["all", "latest", "skip"].includes(def.missed)) throw new TypeError("Unknown missed occurrence policy");
  if (def.missed === "skip") integer(def.graceMs);
  const timed = common + " missed" + (def.missed === "skip" ? " graceMs" : "");
  if (def.kind === "calendar") {
    fields(def, timed + " fromMs timeZone hour minute weekdays");
    return dates(def)(integer(def.fromMs));
  }
  fields(def, timed + " firstAtMs everyMs" + (def.kind === "heartbeat" ? " session instance" : ""));
  if (def.kind === "heartbeat") {
    id(def.session);
    id(def.instance);
  }
  integer(def.everyMs, 1);
  return integer(def.firstAtMs);
}

/** @param {State} state @param {number} now */
function advance(state, now) {
  const def = state.definition;
  let due = state.nextAtMs;
  if (due === null || due > now || "source" in def) return;
  let skipped = 0;
  if (def.kind === "once") {
    state.nextAtMs = null;
  } else if (def.kind === "calendar") {
    const next = dates(def);
    let after = next(due + 1);
    while (def.missed !== "all" && after <= now) {
      skipped++;
      due = after;
      after = next(due + 1);
    }
    state.nextAtMs = after;
  } else {
    if (def.missed !== "all") skipped = Math.floor((now - due) / def.everyMs);
    due += skipped * def.everyMs;
    state.nextAtMs = integer(due + def.everyMs);
  }
  state.sequence = integer(state.sequence + skipped + 1);
  state.skipped += skipped;
  if (def.kind !== "once" && def.missed === "skip" && now - due > def.graceMs) {
    state.skipped++;
    return;
  }
  return { due, sequence: state.sequence, input: { kind: def.kind } };
}

/** @param {Connection} db @param {string} scope @param {TriggerOptions} [options] @returns {TriggerStore} */
export function openTriggers(db, scope, options = {}) {
  id(scope);
  const root = canonical(scope);
  const { minimumWatermark, now } = options;
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_trigger_heads (
    scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, clock INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_guarded_triggers (scope TEXT PRIMARY KEY) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_triggers (
    scope TEXT NOT NULL, name TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(scope, name)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_trigger_inputs (
    scope TEXT NOT NULL, name TEXT NOT NULL, delivery TEXT NOT NULL, data TEXT NOT NULL,
    seq INTEGER NOT NULL, due INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','claimed','skipped')),
    PRIMARY KEY(scope, name, delivery)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS agentkernel_trigger_due ON agentkernel_trigger_inputs(scope,name,seq)
    WHERE status='pending'`);
  const head = db.prepare("SELECT revision, clock FROM agentkernel_trigger_heads WHERE scope=?");
  const guarded = db.prepare("SELECT 1 FROM agentkernel_guarded_triggers WHERE scope=?");
  const time = db.prepare("SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS ms");
  const tick = db.prepare("UPDATE agentkernel_trigger_heads SET revision=revision+1, clock=? WHERE scope=?");
  const load = db.prepare("SELECT data FROM agentkernel_triggers WHERE scope=? AND name=?");
  const put = db.prepare("INSERT OR REPLACE INTO agentkernel_triggers VALUES (?,?,?)");
  const find = db.prepare("SELECT data FROM agentkernel_trigger_inputs WHERE scope=? AND name=? AND delivery=?");
  const pending = db.prepare(`SELECT data, due, seq, delivery FROM agentkernel_trigger_inputs
    WHERE scope=? AND name=? AND status='pending' ORDER BY seq LIMIT 1`);
  const skip = db.prepare(`UPDATE agentkernel_trigger_inputs SET status='skipped'
    WHERE scope=? AND name=? AND status='pending' AND due>?`);
  const enqueue = db.prepare("INSERT INTO agentkernel_trigger_inputs VALUES (?,?,?,?,?,?,'pending')");
  const consume = db.prepare(`UPDATE agentkernel_trigger_inputs SET status='claimed'
    WHERE scope=? AND name=? AND delivery=? AND status='pending'`);

  function position() {
    const row = head.get(root);
    if (!row || typeof row.revision !== "number" || typeof row.clock !== "number") throw new Error("Missing trigger clock");
    const minimum = minimumWatermark ? integer(minimumWatermark()) : 0;
    if (row.revision < minimum || (!minimumWatermark && guarded.get(root))) {
      throw Object.assign(new Error("Missing or stale trigger watermark"), { code: "stale" });
    }
    return { revision: integer(row.revision), clock: integer(row.clock) };
  }

  transaction(db, () => {
    db.prepare("INSERT OR IGNORE INTO agentkernel_trigger_heads VALUES (?,0,0)").run(root);
    if (minimumWatermark) db.prepare("INSERT OR IGNORE INTO agentkernel_guarded_triggers VALUES (?)").run(root);
    position();
  });

  /** @param {string} name @returns {State} */
  function read(name) {
    id(name);
    const row = load.get(root, canonical(name));
    if (typeof row?.data !== "string") throw new Error("Unknown trigger");
    return JSON.parse(row.data);
  }

  /** @param {State} state @param {number} clock */
  function save(state, clock) {
    put.run(root, canonical(state.definition.id), canonical(state));
    tick.run(clock, root);
  }

  /** @param {number} floor */
  function timestamp(floor = 0) {
    const value = now ? now() : time.get()?.ms;
    if (typeof value !== "number") throw new TypeError("Missing authority clock");
    return Math.max(floor, integer(value));
  }

  /** @param {State} state @param {number} [after] */
  function discard(state, after = -1) {
    const dropped = Number(skip.run(root, canonical(state.definition.id), after).changes);
    state.skipped += dropped;
    state.pending -= dropped;
  }

  return {
    watermark: () => position().revision,
    read(name) {
      return transaction(db, () => {
        position();
        return read(name);
      });
    },
    define(definition) {
      const def = JSON.parse(canonical(definition));
      const nextAtMs = firstTime(def);
      return transaction(db, () => {
        const { clock } = position();
        if (load.get(root, canonical(def.id))) {
          const current = read(def.id);
          if (canonical(current.definition) !== canonical(def)) throw new Error("Trigger definition conflict");
          return current;
        }
        const state = { definition: def, mode: /** @type {const} */ ("active"), revision: 1,
          sequence: 0, pending: 0, skipped: 0, nextAtMs };
        save(state, timestamp(clock));
        return state;
      });
    },
    setMode(name, revision, mode) {
      if (!["active", "paused", "disabled"].includes(mode)) throw new TypeError("Invalid trigger mode");
      return transaction(db, () => {
        const { clock } = position();
        const state = read(name);
        integer(revision, 1);
        if (state.revision === revision + 1 && mode === state.mode) return state;
        if (revision !== state.revision) throw new Error("Stale trigger mode");
        if (mode === state.mode) return state;
        if (state.mode === "disabled") throw new Error("Disabled trigger");
        state.mode = mode;
        state.revision = integer(revision + 1);
        if (mode === "disabled") {
          discard(state);
          state.nextAtMs = null;
        }
        save(state, timestamp(clock));
        return state;
      });
    },
    deliver(name, delivery) {
      const data = canonical(delivery);
      fields(delivery, "kind source id payload");
      id(delivery.id);
      if (!Object.hasOwn(delivery, "payload")) throw new TypeError("Missing delivery payload");
      return transaction(db, () => {
        const { clock } = position();
        const state = read(name);
        const def = state.definition;
        if (!("source" in def) || def.source !== delivery.source || def.kind !== delivery.kind) {
          throw new Error("Wrong trigger source");
        }
        const key = canonical(name), input = canonical(delivery.id);
        const prior = find.get(root, key, input);
        if (prior) {
          if (prior.data !== data) throw new Error("Delivery conflict");
          return "duplicate";
        }
        if (state.mode === "disabled") return "disabled";
        const observed = timestamp(clock);
        const quiet = "quietMs" in def ? def.quietMs ?? 0 : 0;
        if (quiet && state.pending) discard(state, observed);
        state.sequence = integer(state.sequence + 1);
        enqueue.run(root, key, input, data, state.sequence, integer(observed + quiet));
        state.pending++;
        save(state, observed);
        return "queued";
      });
    },
    claim(name, record) {
      if (typeof record !== "function" || Object.prototype.toString.call(record) !== "[object Function]") {
        throw new TypeError("Expected a synchronous checkpoint");
      }
      try {
        return transaction(db, () => {
          const { clock } = position();
          const state = read(name);
          if (state.mode !== "active") return;
          const def = state.definition;
          const at = timestamp();
          if (at < clock) return;
          const key = canonical(name);
          let dueMs, sequence;
          /** @type {TriggerOccurrence["input"]} */
          let input;
          if ("source" in def) {
            const first = pending.get(root, key);
            if (!first || typeof first.due !== "number" || first.due > at) return;
            if (Number(consume.run(root, key, String(first.delivery)).changes) !== 1) throw new Error("Lost trigger claim");
            state.pending--;
            dueMs = first.due;
            sequence = Number(first.seq);
            input = JSON.parse(String(first.data));
          } else {
            const before = state.nextAtMs;
            const item = advance(state, at);
            if (!item) {
              if (state.nextAtMs !== before) save(state, at);
              return;
            }
            ({ due: dueMs, sequence, input } = item);
          }
          /** @type {TriggerOccurrence} */
          const event = {
            scope, trigger: name, version: def.version, sequence, dueMs, input,
            key: canonical([scope, name, def.version, sequence]),
            session: def.kind === "heartbeat" ? { mode: "resume", id: def.session, instance: def.instance }
              : def.kind === "signal" ? { mode: "signal", wait: def.wait } : { mode: "new" },
          };
          save(state, at);
          const result = record(structuredClone(event));
          if (result === false) throw rejected;
          if (result !== true) throw new TypeError("Expected a boolean checkpoint result");
          return event;
        });
      } catch (error) {
        if (error !== rejected) throw error;
      }
    },
  };
}
