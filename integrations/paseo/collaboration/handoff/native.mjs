import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");

function requireReview(ok) {
  if (!ok) throw Object.assign(new Error("Unavailable native review"), { code: "REVIEW_REFUSED" });
}

function name(value) {
  requireReview(typeof value === "string" && value.trim() && !value.includes("\0") && value.isWellFormed());
  return value;
}

function principal(account) {
  requireReview(account?.service === false && Array.isArray(account.permissions) &&
    account.permissions.includes("workspace.write") && account.id !== "@host");
  return name(account.id);
}

function declaration(ticket) {
  const { task, agent, instance, messageId, body, artifact } = ticket;
  requireReview(artifact instanceof Uint8Array && artifact.length);
  return {
    task: name(task), agent: name(agent), instance: name(instance), messageId: name(messageId),
    input: hash(name(body)), artifact: hash(artifact),
  };
}

function binding(pair, ticket) {
  const expected = declaration(ticket);
  const row = pair.find(r => r.messageId === expected.messageId);
  requireReview(row && Object.entries(expected).every(([key, value]) => row[key] === value));
  return row;
}

export function openNative(file, scope) {
  name(scope);
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS review_pairs (scope TEXT PRIMARY KEY, pair TEXT NOT NULL) STRICT`);
  const read = db.prepare("SELECT pair FROM review_pairs WHERE scope=?");
  const save = db.prepare(`INSERT INTO review_pairs VALUES (?, ?)
    ON CONFLICT(scope) DO UPDATE SET pair=excluded.pair`);
  const load = () => JSON.parse(read.get(scope)?.pair ?? "[]");

  function change(update) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const pair = load();
      const outcome = update(pair);
      if (outcome === "applied") save.run(scope, JSON.stringify(pair));
      db.exec("COMMIT");
      return outcome;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }

  function register(account, tickets) {
    const owner = principal(account);
    requireReview(Array.isArray(tickets) && tickets.length === 2);
    const rows = tickets.map(ticket => {
      const entry = declaration(ticket);
      const successor = ticket.successor === undefined ? null : name(ticket.successor);
      requireReview(successor !== owner && successor !== "@host");
      return { ...entry, origin: owner, owner, successor, epoch: 0, status: "queued" };
    });
    const [a, b] = rows;
    requireReview(a.agent === b.agent && a.instance === b.instance && a.task !== b.task &&
      a.messageId !== b.messageId && a.artifact !== b.artifact);
    return change(pair => {
      if (pair.length) {
        for (const [i, ticket] of tickets.entries()) {
          const row = binding(pair, ticket);
          requireReview(row === pair[i] && row.origin === owner && row.owner === owner &&
            row.successor === rows[i].successor);
        }
        return "duplicate";
      }
      pair.push(...rows);
      return "applied";
    });
  }

  function claim(account, ticket) {
    const actor = principal(account);
    return change(pair => {
      const row = binding(pair, ticket);
      requireReview(row.owner === actor && row.origin === actor);
      if (row.status !== "queued") return "duplicate";
      row.status = "inflight";
      return "applied";
    });
  }

  function capture(ticket, identity, output, sender) {
    const { pid, session, turn, item, assistant, message, input } = identity;
    requireReview(Number.isSafeInteger(pid) && pid > 0 &&
      [session, turn, item, assistant].every(id => typeof id === "string" && /^[a-f0-9]{64}$/.test(id)));
    const proof = { pid, session, turn, item, assistant, output: hash(name(output)) };
    return change(pair => {
      const row = binding(pair, ticket);
      requireReview(row.status !== "queued" && sender.owner === row.origin && sender.agent === row.agent &&
        Array.isArray(sender.ids) && sender.ids.length === 1 && sender.ids[0] === row.messageId &&
        sender.body === ticket.body && message === hash(row.messageId) && input === row.input &&
        identity.output === proof.output);
      if (row.proof) {
        requireReview(JSON.stringify(row.proof) === JSON.stringify(proof));
        return "duplicate";
      }
      const other = pair.find(r => r !== row).proof;
      if (other) requireReview(other.pid === pid && other.session === session && other.turn !== turn &&
        other.item !== item && other.assistant !== assistant);
      row.proof = proof;
      row.output = output;
      row.status = "captured";
      return "applied";
    });
  }

  function handoff(account, task, epoch) {
    const actor = principal(account);
    return change(pair => {
      const row = pair.find(r => r.task === task);
      requireReview(row?.owner === actor && row.epoch === epoch && row.successor &&
        (row.status === "inflight" || row.status === "captured"));
      row.owner = row.successor;
      row.successor = null;
      row.epoch++;
      return "applied";
    });
  }

  function owned(pair, actor, messageId) {
    const row = pair.find(r => r.messageId === messageId);
    requireReview(row?.owner === actor);
    return row;
  }

  function collect(account, messageId) {
    const actor = principal(account);
    return change(pair => {
      const row = owned(pair, actor, messageId);
      requireReview(row.proof);
      if (row.notification) return "duplicate";
      row.notification = "a1-" + hash(JSON.stringify([scope, messageId]));
      row.order = pair.filter(r => r.notification).length;
      row.status = "pending";
      return "applied";
    });
  }

  function next(account) {
    const actor = principal(account);
    let item = null;
    change(pair => {
      const row = pair.filter(r => r.owner === actor && ["pending", "claimed"].includes(r.status))
        .sort((a, b) => a.order - b.order)[0];
      if (!row) return;
      item = { id: row.notification, task: row.task, body: row.output };
      if (row.status === "claimed") return;
      row.status = "claimed";
      return "applied";
    });
    return item;
  }

  function ack(account, id) {
    const actor = principal(account);
    return change(pair => {
      const row = pair.find(r => r.notification === id);
      requireReview(row?.owner === actor && ["claimed", "accepted"].includes(row.status));
      if (row.status === "accepted") return "duplicate";
      row.status = "accepted";
      return "applied";
    });
  }

  function inspect(account, messageId) {
    const row = owned(load(), principal(account), messageId);
    const { task, owner, epoch, artifact, status } = row;
    return { task, owner, epoch, artifact, status,
      ...(row.notification && { notification: row.notification, result: row.output }) };
  }

  return { register, claim, capture, handoff, collect, next, ack, inspect,
    close() { if (db.isOpen) db.close(); } };
}
