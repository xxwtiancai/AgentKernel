/** @import { AllocationGrant } from "../agentkernel/allocation.js" */
/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { Budget, BudgetDecision, BudgetIdentity, BudgetMeasure, BudgetQuote, BudgetReason, BudgetRecord, BudgetRule, BudgetTotal, BudgetUsage } from "../agentkernel/budget.js" */
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { checkJournal } from "./migration.js";
import { transaction } from "./transaction.js";

const measures = new Set(["tokens", "turns", "costMicros", "durationMs", "requests", "contextTokens"]);

/** @param {number} value @param {number} [minimum] */
function quantity(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError("Invalid budget quantity");
  return value;
}

/** @param {object} value @param {string[]} keys */
function fields(value, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(k => !keys.includes(k))) throw new TypeError("Invalid budget fields");
}

/** @param {BudgetUsage} usage */
function checkUsage(usage) {
  fields(usage, [...measures]);
  for (const amount of Object.values(usage)) quantity(amount);
}

/** @param {BudgetRule} rule @param {BudgetRecord[]} entries @param {number} nowMs @returns {BudgetTotal} */
function total(rule, entries, nowMs) {
  const { metric } = rule;
  const window = "windowMs" in rule ? rule.windowMs : undefined;
  let charged = 0, held = 0, estimated = 0, projected = 0, unknown = 0, breached = false;
  for (const row of entries) {
    if (row.phase === "not-started") continue;
    const at = metric === "launches" ? row.startedAtMs : row.recordedAtMs[metric];
    const ceiling = metric === "launches" ? 1 : row.quote.ceiling?.[metric];
    if (at !== undefined) {
      const actual = metric === "launches" ? 1 : row.actual[metric];
      if (actual === undefined) throw new Error("Missing measured usage");
      if (rule.mode === "hard" && (ceiling === undefined || actual > ceiling)) breached = true;
      if (window === undefined || nowMs - at < window) charged = quantity(charged + actual);
    } else {
      const estimate = metric === "launches" ? 1 : row.quote.estimate?.[metric];
      if (row.phase === "unknown" || row.phase === "partial" || (ceiling === undefined && estimate === undefined)) {
        unknown++;
      }
      if (ceiling !== undefined) held = quantity(held + ceiling);
      if (estimate !== undefined) estimated = quantity(estimated + estimate);
      projected = quantity(projected + (estimate ?? ceiling ?? 0));
    }
  }
  return { rule: { ...rule }, charged, held, estimated, projected, unknown, breached };
}

/** @param {BudgetTotal} state @param {BudgetQuote} quote @param {BudgetIdentity} identity
 * @param {number} nowMs @returns {BudgetReason["code"] | undefined} */
function check(state, quote, identity, nowMs) {
  const { rule, charged, held, projected, unknown, breached } = state;
  const { metric, limit } = rule;
  if (breached) return "breach";
  if (rule.mode === "spend") {
    const value = identity.spend;
    if (!value || quantity(value.validUntilMs) <= nowMs) return "unknown";
    if (quantity(value.costMicros) >= limit) return "limit";
    return;
  }
  const perRequest = metric === "contextTokens";
  const bound = metric === "launches" ? 1 : quote.ceiling?.[metric];
  if (rule.mode === "hard") {
    if (bound === undefined) return "unknown";
    if (metric !== "launches" && !identity.enforced?.includes(metric)) return "unenforced";
    if (bound > (perRequest ? limit : limit - charged - held)) return "limit";
  } else {
    const amount = metric === "launches" ? 1 : quote.estimate?.[metric] ?? bound;
    if (amount === undefined || !perRequest && unknown) return "unknown";
    if (amount > (perRequest ? limit : limit - charged - projected)) return "limit";
  }
}

/** @param {Connection} db @param {string} account @param {readonly BudgetRule[]} input @returns {Budget} */
export function openBudget(db, account, input) {
  id(account);
  const key = canonical(account);
  const encoded = canonical(input);
  /** @type {BudgetRule[]} */
  const rules = JSON.parse(encoded);
  if (!Array.isArray(rules) || !rules.length) throw new TypeError("Missing budget rules");
  for (const rule of rules) {
    fields(rule, ["metric", "mode", "limit", "windowMs"]);
    if ((!measures.has(rule.metric) && rule.metric !== "launches") ||
        !["hard", "warn", "spend"].includes(rule.mode) ||
        (rule.mode === "spend" && rule.metric !== "costMicros")) throw new TypeError("Invalid budget rule");
    quantity(rule.limit);
    if (Object.hasOwn(rule, "windowMs")) {
      if (rule.metric === "contextTokens" || rule.mode === "spend" || rule.windowMs === undefined) {
        throw new TypeError("Unexpected window");
      }
      quantity(rule.windowMs, 1);
    }
  }
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_budgets (
    account TEXT PRIMARY KEY, rules TEXT NOT NULL, clock INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_budget_grants (
    grant_id TEXT PRIMARY KEY, account TEXT NOT NULL, record TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS agentkernel_budget_accounts ON agentkernel_budget_grants(account)`);
  const head = db.prepare("SELECT rules, clock FROM agentkernel_budgets WHERE account=?");
  const advance = db.prepare("UPDATE agentkernel_budgets SET clock=? WHERE account=?");
  const find = db.prepare("SELECT account, record FROM agentkernel_budget_grants WHERE grant_id=?");
  const list = db.prepare("SELECT record FROM agentkernel_budget_grants WHERE account=?");
  const insert = db.prepare("INSERT INTO agentkernel_budget_grants VALUES (?,?,?)");
  const save = db.prepare("UPDATE agentkernel_budget_grants SET record=? WHERE grant_id=? AND account=?");
  transaction(db, () => {
    db.prepare("INSERT OR IGNORE INTO agentkernel_budgets VALUES (?,?,0)").run(key, encoded);
    if (head.get(key)?.rules !== encoded) throw new Error("Budget rules conflict");
  });

  /** @param {number} nowMs @param {boolean} [write] */
  function clock(nowMs, write = true) {
    const row = head.get(key);
    if (row?.rules !== encoded || typeof row.clock !== "number") throw new Error("Budget authority changed");
    quantity(nowMs, row.clock);
    if (write) advance.run(nowMs, key);
  }

  /** @param {string} grantId @returns {BudgetRecord | undefined} */
  function lookup(grantId) {
    id(grantId);
    const row = find.get(canonical(grantId));
    if (row && row.account !== key) throw new Error("Grant belongs to another account");
    return row && JSON.parse(String(row.record));
  }

  /** @param {AllocationGrant} grant @param {BudgetIdentity} caller */
  function verify(grant, caller) {
    const { scope, holder, instance } = grant.request;
    for (const name of [scope, holder, instance]) id(name);
    if (caller.authorized !== true || caller.account !== account || caller.scope !== scope ||
        caller.holder !== holder || caller.instance !== instance) throw new Error("Budget authority mismatch");
    if (caller.enforced !== undefined && !Array.isArray(caller.enforced)) throw new TypeError("Invalid enforcement");
    const value = canonical(grant);
    const entry = lookup(grant.id);
    if (entry && canonical(entry.grant) !== value) throw new Error("Grant conflict");
    return entry;
  }

  /** @param {number} nowMs @param {string} [omit] */
  function totals(nowMs, omit) {
    /** @type {BudgetRecord[]} */
    const entries = list.all(key).map(row => JSON.parse(String(row.record)));
    const prior = omit === undefined ? entries : entries.filter(row => row.grant.id !== omit);
    return rules.map(rule => total(rule, prior, nowMs));
  }

  return {
    lookup,
    read(nowMs) {
      return transaction(db, () => {
        clock(nowMs, false);
        return totals(nowMs);
      });
    },
    reserve(grant, quote, nowMs, identity) {
      const input = canonical(quote);
      fields(quote, ["estimate", "ceiling"]);
      if (quote.estimate !== undefined) checkUsage(quote.estimate);
      if (quote.ceiling !== undefined) checkUsage(quote.ceiling);
      return transaction(db, /** @returns {BudgetDecision} */ () => {
        clock(nowMs);
        const existing = verify(grant, identity);
        /** @type {BudgetReason[]} */
        const blocked = [];
        /** @type {BudgetReason[]} */
        const warnings = [];
        if (existing) {
          if (canonical(existing.quote) !== input) throw new Error("Budget quote conflict");
          return { status: "duplicate", blocked, warnings };
        }
        if (quantity(grant.expiresAtMs) <= nowMs) throw new RangeError("Expired grant");
        for (const state of totals(nowMs)) {
          const code = check(state, quote, identity, nowMs);
          if (code) (state.rule.mode === "warn" ? warnings : blocked).push({ metric: state.rule.metric, code });
        }
        if (blocked.length) return { status: "denied", blocked, warnings };
        insert.run(canonical(grant.id), key, canonical({ grant, quote, reservedAtMs: nowMs,
          phase: "reserved", actual: {}, recordedAtMs: {} }));
        return { status: "reserved", blocked, warnings };
      });
    },
    claim(grant, nowMs, identity) {
      if (db.isTransaction) throw new Error("Wait for the outermost commit");
      return transaction(db, () => {
        clock(nowMs);
        const prior = verify(grant, identity);
        if (!prior || prior.phase !== "reserved" || nowMs >= grant.expiresAtMs) return false;
        for (const state of totals(nowMs, grant.id)) {
          if (state.rule.mode !== "warn" && check(state, prior.quote, identity, nowMs)) return false;
        }
        save.run(canonical({ ...prior, phase: "inflight", startedAtMs: nowMs }), canonical(grant.id), key);
        return true;
      });
    },
    observe(grant, evidence, nowMs, identity) {
      return transaction(db, () => {
        clock(nowMs);
        const prior = verify(grant, identity);
        if (!prior) throw new Error("Unknown budget grant");
        if (evidence === "not-started") {
          if (prior.phase === "not-started") return false;
          if (Object.keys(prior.actual).length) throw new Error("Already charged");
          save.run(canonical({ ...prior, phase: evidence }), canonical(grant.id), key);
          return true;
        }
        if (prior.phase === "not-started" || prior.phase === "reserved") throw new Error("No budget claim");
        if (evidence === "unknown") {
          if (prior.phase !== "inflight") return false;
          save.run(canonical({ ...prior, phase: evidence }), canonical(grant.id), key);
          return true;
        }
        canonical(evidence);
        checkUsage(evidence);
        const actual = { ...prior.actual };
        const recordedAtMs = { ...prior.recordedAtMs };
        let changed = false;
        for (const metric of /** @type {BudgetMeasure[]} */ (Object.keys(evidence))) {
          if (actual[metric] !== undefined) {
            if (actual[metric] !== evidence[metric]) throw new Error("Conflicting charge");
          } else {
            actual[metric] = evidence[metric];
            recordedAtMs[metric] = nowMs;
            changed = true;
          }
        }
        if (!changed) return false;
        const done = rules.every(({ metric }) => metric === "launches" || actual[metric] !== undefined);
        save.run(canonical({ ...prior, phase: done ? "settled" : "partial", actual, recordedAtMs }),
          canonical(grant.id), key);
        return true;
      });
    },
  };
}
