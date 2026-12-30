import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { openStore, transaction } from "agentkernel-scheduler/sqlite";

const scope = "csv-review";
const host = "@host";
const tasks = [
  { id: "implement", owner: "Alex", title: "Fix CSV escaping", after: [] },
  { id: "review", owner: "Maya", title: "Review the export patch", after: ["implement"] },
  { id: "verify", owner: "Sam", title: "Check edge cases", after: ["implement"] },
  { id: "export", owner: "Alex", title: "Generate the CSV", after: ["review", "verify"] },
];
const caps = { routes: [], dedup: false, lookup: false, cancel: false };
const actions = {
  waiting: ["approve", "reject", "handoff", "cancel"],
  ready: ["run", "handoff", "cancel"],
  blocked: ["handoff", "cancel"],
  failed: ["retry"],
};

function field(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text)
    ? '"' + text.replaceAll('"', '""') + '"'
    : text;
}

const sample = [[0, 'a"b', null], [1, "two, parts", "ok"], [2, "two\nlines", ""]];
const exported = () => ["id,note,tail", ...sample.map(row => row.map(field).join(","))].join("\r\n") + "\r\n";
const diff = ["  function field(value) {", '-  return String(value || "");',
  ...field.toString().split("\n").slice(1, -1).map(line => "+" + line), "  }"].join("\n");
const details = {
  implement: "Preserve zero and empty columns. Escape quotes, commas and line breaks.",
  review: "Check how field() handles empty values, embedded quotes and multiline cells before export.",
  verify: "Run the exporter with zero, missing values, quotes, commas and embedded line breaks.",
  export: "Create a three-row export with the reviewed formatter.",
};

function refuse(code) {
  throw Object.assign(new Error("Desk command " + code), { code });
}

function validate(command) {
  if (!command || Object.keys(command).sort().join() !== "action,id,key,revision" ||
      !Number.isSafeInteger(command.revision) || command.revision < 0 ||
      ![command.id, command.action, command.key].every(value =>
        typeof value === "string" && value.trim() && value.length <= 128 && value.isWellFormed() && !value.includes("\0"))) {
    refuse("invalid");
  }
}

export function openDesk(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS desk_history (
      id INTEGER PRIMARY KEY, task TEXT NOT NULL, text TEXT NOT NULL, key TEXT UNIQUE, command TEXT
    ) STRICT`);
  const store = openStore(db, scope);
  const history = db.prepare("SELECT CAST(id AS TEXT) AS id, task, text FROM desk_history ORDER BY desk_history.id");
  const previous = db.prepare("SELECT command FROM desk_history WHERE key=?");
  const record = db.prepare("INSERT INTO desk_history(task,text,key,command) VALUES (?,?,?,?)");
  const log = (task, text) => record.run(task, text, null, null);
  const facts = (principal, selected) => ({
    mode: "L2", namespace: "console", principal, instance: principal, generation: 1,
    authorized: true, policy: "local-example", capacity: 1, nowMs: Date.now(),
    targets: Object.fromEntries(tasks.map(({ id }) =>
      [id, { instance: id, state: selected === id ? "idle" : "held", caps }])),
  });

  function apply(actor, fact, selected) {
    const result = store.apply({ actor, scope, schema: 2, id: randomUUID(), fact }, facts(actor, selected));
    if (result.outcome !== "applied") refuse(result.outcome);
    return result.actions;
  }

  function dispatch(id) {
    const [action] = apply(host, { kind: "tick" }, id);
    if (action?.intent.task !== id) refuse("blocked");
  }

  // Only these pure local operations can be recovered by recomputing after a crash.
  function settle() {
    for (;;) {
      const [pending] = store.read().graph.pending;
      if (!pending) return;
      const { target, attempt, grant, kind, messageIds } = pending.intent;
      if (kind !== "start" && kind !== "resume") refuse("unexpected");
      if (pending.state === "ready" && !store.claim(pending.id, facts(host, target))) continue;
      transaction(db, () => {
        const { graph } = store.read();
        if (!graph.pending.some(a => a.id === pending.id && a.state === "inflight")) return;
        const task = graph.tasks.find(item => item.id === target);
        if (target === "review" && kind === "start") {
          const question = { kind: "question", id: randomUUID(), to: task.owner, followOwner: true,
            body: "Approve the change to field()?" };
          apply(target, { kind: "park", attempt, grant, open: [question],
            waitFor: [{ kind: "question", id: question.id }] });
          log(target, task.owner + " received the review request.");
          return;
        }
        let outcome = "succeeded", result;
        if (target === "review") {
          const answer = graph.mail.find(m => m.kind === "answer" && messageIds.includes(m.id));
          if (answer.body === "reject") outcome = "failed";
          result = task.owner + (outcome === "failed" ? " requested changes." : " approved the export patch.");
        } else if (target === "verify") {
          const expected = 'id,note,tail\r\n0,"a""b",\r\n1,"two, parts",ok\r\n2,"two\nlines",\r\n';
          if (exported() !== expected) outcome = "failed";
          result = outcome === "failed" ? "CSV output differs from the expected rows." : "All three sample rows matched.";
        } else if (target === "implement") {
          result = diff;
        } else {
          result = exported();
        }
        apply(target, { kind: "report", attempt, grant, outcome, result });
        apply(host, { kind: "release", grant });
        log(target, target === "implement" ? task.owner + " submitted a patch for field()." :
          target === "export" ? task.owner + " generated the CSV." : result);
        if (target === "implement") dispatch("review");
      });
    }
  }

  function read() {
    return transaction(db, () => {
      const { graph } = store.read();
      const patch = graph.tasks.find(task => task.id === "implement").result;
      return {
        workspace: "CSV export", revision: graph.revision,
        tasks: graph.tasks.map(({ id, input: title, owner, status, after, result }) => ({
          id, title, owner, status, after, actions: [...(actions[status] ?? [])],
          detail: status === "cancelled" ? "Cancelled by " + owner + "." :
            id === "implement" ? details.implement : result ?? details[id],
          ...((id === "review" || id === "implement") && patch && { diff: patch }),
        })),
        history: history.all().map(row => ({ ...row })),
      };
    });
  }

  function act(command) {
    validate(command);
    const { id, action, key, revision } = command;
    const encoded = JSON.stringify([id, action, revision]);
    transaction(db, () => {
      const prior = previous.get(key);
      if (prior) {
        if (prior.command !== encoded) refuse("conflict");
        return;
      }
      const { graph } = store.read();
      if (graph.revision !== revision || graph.pending.length) refuse("stale");
      const task = graph.tasks.find(item => item.id === id);
      if (!task || !actions[task.status]?.includes(action)) refuse("denied");
      if (graph.tasks.find(item => item.id === "implement").result !== diff) refuse("stale");
      const { owner, epoch } = task;
      const control = { task: id, epoch };
      let text;
      if (action === "handoff") {
        const to = owner === "Maya" ? "Jordan" : "Maya";
        apply(owner, { ...control, kind: "handoff", to });
        text = owner + " handed the task to " + to + ".";
      } else if (action === "cancel") {
        apply(owner, { ...control, kind: "stop" });
        text = owner + " cancelled the task.";
      } else if (action === "approve" || action === "reject") {
        apply(owner, { kind: "post", mail: { kind: "answer", id: randomUUID(), task: id,
          attempt: task.current, replyTo: task.waitsFor[0].id, from: owner, to: task.target, body: action } });
        dispatch(id);
        text = owner + " returned a decision.";
      } else {
        if (action === "retry") apply(owner, { ...control, kind: "retry" });
        dispatch(id);
        text = owner + (action === "retry" ? " retried the task." : " started the task.");
      }
      record.run(id, text, key, encoded);
    });
    settle();
    return read();
  }

  function close() {
    if (!db.isOpen) return;
    store.close();
    db.close();
  }

  try {
    transaction(db, () => {
      if (store.read().graph.tasks.length) return;
      for (const { id, owner, title, after } of tasks) {
        apply(owner, { kind: "submit", task: id, lane: owner, input: title, after, to: id });
        log(id, title + " assigned to " + owner + ".");
      }
      dispatch("implement");
    });
    settle();
    return { read, act, close };
  } catch (error) {
    close();
    throw error;
  }
}
