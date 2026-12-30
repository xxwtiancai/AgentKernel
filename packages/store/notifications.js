/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { NoticeAction, NoticeBinding, NoticeLink, NoticePermission, NoticeSettings, NotificationOptions, Notifications } from "../agentkernel/notifications.js" */
import { id, uniqueIds } from "../core/graph.js";
import { readInbox } from "../core/inbox.js";
import { selectMail } from "../core/mailbox.js";
import { canonical } from "../core/wire.js";
import { operationWrite } from "./operations.js";
import { openStore } from "./sqlite.js";

/** @param {"denied" | "stale" | "conflict" | "uncommitted"} code @returns {never} */
function fail(code) {
  throw Object.assign(new Error("Notification " + code), { code });
}

/** @param {number} value */
function positive(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError("Invalid notification bound");
}

/** @param {Connection} db @param {string} scope @param {NotificationOptions} options @returns {Notifications} */
export function openNotifications(db, scope, { current, verify, batchSize, intervalMs, store: settings }) {
  positive(batchSize);
  positive(intervalMs);
  const store = openStore(db, scope, settings);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_notice_devices (
    device TEXT PRIMARY KEY, revision INTEGER NOT NULL, muted INTEGER NOT NULL, nextMs INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_notice_actions (
    device TEXT NOT NULL, request TEXT NOT NULL, action TEXT NOT NULL, outcome TEXT, proof TEXT,
    PRIMARY KEY (device, request)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_notice_deliveries (
    device TEXT NOT NULL, message TEXT NOT NULL, request TEXT NOT NULL, PRIMARY KEY (device, message)
  ) STRICT`);
  const prefs = db.prepare("SELECT * FROM agentkernel_notice_devices WHERE device=?");
  const save = db.prepare("INSERT OR REPLACE INTO agentkernel_notice_devices VALUES (?,?,?,?)");
  const find = db.prepare("SELECT * FROM agentkernel_notice_actions WHERE device=? AND request=?");
  const pending = db.prepare(`SELECT action FROM agentkernel_notice_actions
    WHERE device=? AND outcome IS NULL ORDER BY rowid`);
  const reserve = db.prepare("INSERT INTO agentkernel_notice_actions VALUES (?,?,?,NULL,NULL)");
  const settle = db.prepare(`UPDATE agentkernel_notice_actions SET outcome=?, proof=?
    WHERE device=? AND request=? AND outcome IS NULL`);
  const sent = db.prepare("SELECT message FROM agentkernel_notice_deliveries WHERE device=?");
  const hold = db.prepare("INSERT INTO agentkernel_notice_deliveries VALUES (?,?,?)");
  const release = db.prepare("DELETE FROM agentkernel_notice_deliveries WHERE device=? AND request=?");

  /** @param {NoticePermission} permission */
  function access(permission) {
    const auth = current();
    const { facts, permissions, device, routes } = auth;
    if (!Array.isArray(permissions) || !permissions.includes("view") || !permissions.includes(permission) ||
        !Array.isArray(routes) || facts.memberGeneration === undefined || !device) fail("denied");
    id(device.installation);
    positive(device.generation);
    const state = store.read();
    const { revision } = state.graph;
    const recipient = { scope, actor: facts.principal, generation: facts.memberGeneration, instance: facts.instance };
    const page = readInbox(state, { ...recipient, revision, view: "all", limit: Number.MAX_SAFE_INTEGER }, facts);
    if (page.kind !== "page" || page.hasMore) fail("denied");
    const key = canonical([recipient, device.installation, device.generation]);
    /** @type {NoticeBinding} */
    const binding = { recipient, device: { installation: device.installation, generation: device.generation },
      generation: facts.generation, namespace: facts.namespace, policy: facts.policy };
    const row = prefs.get(key);
    /** @type {NoticeSettings} */
    const preference = { ...binding, muted: row?.muted === 1, revision: Number(row?.revision ?? 0) };
    const nextAtMs = Number(row?.nextMs ?? 0);
    const active = new Map(state.graph.tasks.map(t => [t.id, t.current]));
    /** @type {Map<string, NoticeLink>} */
    const links = new Map();
    /** @type {NoticeLink[]} */
    const unread = [];
    for (const { id: message, task, attempt, readAtMs } of page.items) {
      /** @type {NoticeLink} */
      let link = { ...binding, message };
      if (task && attempt) {
        const matches = routes.filter(r => r.task === task && r.attempt === attempt);
        const route = matches.length === 1 && active.get(task) === attempt ? matches[0] : undefined;
        if (route) {
          id(route.pane);
          id(route.instance);
        }
        link = { ...link, task, attempt,
          ...(route && { route: { task, attempt, pane: route.pane, instance: route.instance } }) };
      }
      links.set(message, link);
      if (readAtMs === undefined) unread.push(link);
    }
    return { auth, state, key, links, unread, preference, nextAtMs };
  }

  /** @typedef {ReturnType<typeof access>} View */
  /** @param {View} view @param {NoticeLink} link */
  function matches(view, link) {
    const expected = view.links.get(link.message);
    return !!expected && canonical(expected) === canonical(link);
  }

  /** @param {View} view @param {readonly NoticeLink[]} links @returns {"applied" | "duplicate"} */
  function mark(view, links) {
    if (!view.auth.permissions.includes("mark")) fail("denied");
    const { facts } = view.auth;
    const revision = view.state.graph.revision;
    if (!Array.isArray(links) || !links.length) throw new TypeError("Expected notifications");
    for (const link of links) if (!matches(view, link)) fail("stale");
    const messages = links.map(l => l.message);
    uniqueIds(messages);
    const event = canonical(["notice-read", view.key, revision, messages]);
    const { outcome } = store.apply({ schema: 2, actor: facts.principal, scope, id: event,
      fact: { kind: "inbox", operation: "read", messages, revision } }, facts, revision);
    if (outcome !== "applied" && outcome !== "duplicate") fail(outcome);
    return outcome;
  }

  /** @param {View} view @param {string} request */
  function requestKey(view, request) {
    id(request);
    return canonical([view.preference.namespace, request]);
  }

  /** @param {NoticeAction} action */
  function original(action) {
    return action.kind === "focus" ? action.link : action.links[0];
  }

  /** @param {View} view @param {string} request */
  function command(view, request) {
    // Older rows use a string key. The stored action still identifies its originating connection.
    const row = find.get(view.key, requestKey(view, request)) ?? find.get(view.key, canonical(request));
    if (!row) return;
    const action = /** @type {NoticeAction} */ (JSON.parse(String(row.action)));
    const link = original(action);
    if (link.namespace !== view.preference.namespace) return;
    if (link.policy !== view.preference.policy || link.generation !== view.preference.generation) fail("stale");
    return { action, outcome: row.outcome, proof: row.proof, requestKey: String(row.request) };
  }

  /** @param {NoticeAction} action */
  function permission(action) {
    return action.kind === "display" ? "notify" : "focus";
  }

  const write = store[operationWrite];
  return {
    view() {
      return write(() => {
        const { key, preference, unread, nextAtMs } = access("view");
        return { settings: preference, unread, nextAtMs,
          pending: pending.all(key).flatMap(row => {
            const action = /** @type {NoticeAction} */ (JSON.parse(String(row.action)));
            return original(action).namespace === preference.namespace ? [action.request] : [];
          }) };
      });
    },
    mute(expected, muted) {
      if (typeof muted !== "boolean") throw new TypeError("Expected mute choice");
      return write(() => {
        const { key, preference, nextAtMs } = access("mute");
        if (canonical(expected) !== canonical(preference)) fail("stale");
        if (preference.muted === muted) return "duplicate";
        save.run(key, preference.revision + 1, Number(muted), nextAtMs);
        return "applied";
      });
    },
    mark: links => write(() => mark(access("mark"), links)),
    take(request) {
      if (db.isTransaction) fail("uncommitted");
      return write(() => {
        const view = access("notify");
        const { auth, state, unread, key, preference, nextAtMs } = view;
        const prior = command(view, request);
        if (prior) {
          if (prior.action.kind !== "display") fail("conflict");
          return;
        }
        const now = auth.facts.nowMs;
        if (auth.consent !== true || auth.connected !== true || preference.muted || now < nextAtMs) return;
        const excluded = new Set(sent.all(key).map(r => r.message));
        const priorities = new Map(state.broadcasts?.flatMap(group => (group.recipients ?? [])
          .map(copy => /** @type {const} */ ([copy.message, group.priority]))));
        const reader = preference.recipient;
        const { revision } = state.graph;
        const entries = unread.map(({ message }, sequence) => ({
          scope, to: reader.actor, generation: reader.generation, id: message, type: "notification",
          visible: true, unread: !excluded.has(canonical(message)), priority: priorities.get(message) ?? "normal", sequence
        }));
        const selected = selectMail({ reader, revision, complete: true, authorized: true, order: "priority", entries },
          { ...reader, revision, types: ["notification"], limit: batchSize });
        if (selected.kind !== "selected") fail("stale");
        if (!selected.messageIds.length) return;
        const links = selected.messageIds.map(message => view.links.get(message) ?? fail("stale"));
        const action = { kind: /** @type {const} */ ("display"), request, links };
        const token = requestKey(view, request);
        reserve.run(key, token, canonical(action));
        for (const link of links) hold.run(key, canonical(link.message), token);
        positive(now + intervalMs);
        save.run(key, preference.revision, 0, now + intervalMs);
        return action;
      });
    },
    focus(request, link) {
      if (db.isTransaction) fail("uncommitted");
      return write(() => {
        const view = access("focus");
        if (!view.auth.permissions.includes("mark") || view.auth.connected !== true) fail("denied");
        if (!matches(view, link) || link.task && !link.route) fail("stale");
        const action = { kind: /** @type {const} */ ("focus"), request, link };
        const prior = command(view, request);
        if (prior) {
          if (canonical(prior.action) !== canonical(action)) fail("conflict");
          return;
        }
        reserve.run(view.key, requestKey(view, request), canonical(action));
        return action;
      });
    },
    inspect(request) {
      if (db.isTransaction) fail("uncommitted");
      return write(() => {
        const view = access("view");
        const prior = command(view, request);
        if (!prior || prior.outcome !== null) return;
        const { action } = prior;
        if (!view.auth.permissions.includes(permission(action))) fail("denied");
        const links = action.kind === "display" ? action.links : [action.link];
        for (const link of links) if (!matches(view, link)) fail("stale");
        return action;
      });
    },
    record(request, reference) {
      id(reference);
      return write(() => {
        const initial = access("view");
        const prior = command(initial, request);
        if (!prior) fail("stale");
        const { action } = prior;
        const required = permission(action);
        if (!initial.auth.permissions.includes(required)) fail("denied");
        if (prior.outcome !== null) {
          if (prior.proof !== canonical(reference)) fail("conflict");
          return "duplicate";
        }
        const proof = verify(reference);
        const live = access(required);
        if (live.key !== initial.key || live.preference.namespace !== initial.preference.namespace ||
            live.preference.generation !== initial.preference.generation ||
            live.preference.policy !== initial.preference.policy) fail("stale");
        if (!proof) return "unknown";
        if (canonical(proof.action) !== canonical(action) ||
            (proof.outcome !== "applied" && proof.outcome !== "rejected")) fail("conflict");
        /** @type {"applied" | "rejected" | "stale"} */
        let outcome = proof.outcome;
        if (action.kind === "focus" && outcome === "applied") {
          if (live.auth.connected !== true || !live.auth.permissions.includes("mark")) fail("denied");
          if (matches(live, action.link)) mark(live, [action.link]);
          else outcome = "stale";
        }
        if (action.kind === "display" && outcome === "rejected") release.run(live.key, prior.requestKey);
        if (Number(settle.run(outcome, canonical(reference), live.key, prior.requestKey).changes) !== 1) {
          fail("conflict");
        }
        return outcome;
      });
    },
    close: store.close
  };
}
