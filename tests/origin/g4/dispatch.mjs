import { DatabaseSync } from "node:sqlite";
import { OrcaTasks } from "../orca.mjs";
import { transition } from "../t3-pressure.mjs";
import { claimTaskForStart } from "./orca.mts";
import { give, nextJob } from "./t3.mts";

export function localClaim(task, { reserved, gated, prior, latest, worker, retryOf }) {
  const db = {
    placement: reserved && { state: "reserved" },
    decisionGates: { listGates: () => gated ? [{ status: "pending" }] : [] },
    dispatches: {
      getDispatchContextById: id => id === prior?.id ? prior : undefined,
      getDispatchContext: id => id === task.id ? latest : undefined,
    },
    workerDispatches: { getWorkerDispatch: id => id === prior?.id ? worker : undefined },
    tasks: { getTask: id => id === task.id ? task : undefined },
  };
  return claimTaskForStart(db, task, { retryOf });
}

function orcaOrder(queue, parents, policy, step) {
  const possible = queue.filter(job => !step.waiting?.includes(job.checkout) && !step.blockedModels?.includes(job.model));
  if (policy === "priority") possible.sort((a, b) => b.priority - a.priority);
  if (policy === "fair") possible.sort((a, b) => parents.indexOf(a.parent) - parents.indexOf(b.parent));
  return possible[0];
}

function t3Order(queue, policy, step) {
  const pending = policy === "fair" ? queue : queue.map(job => ({
    ...job, parent: job.id, parentTurn: policy === "priority" ? -job.priority : job.arrival,
  }));
  const modelResets = new Map((step.blockedModels ?? []).map(model => [model, { model }]));
  return nextJob({ pending, modelResets }, new Set(step.waiting));
}

function t3Room(held, job, limits) {
  const rows = [];
  const add = (run_id, pool, count, state) => {
    for (let i = 0; i < count; i++) {
      rows.push({ seq: rows.length, name: pool + i, run_id, pool, size: limits[pool], paused: 0, state });
    }
  };
  for (const row of held) add(row.task, row.pool, row.units, "held");
  const start = rows.length;
  for (const [pool, units] of Object.entries(job.needs)) add(job.id, pool, units, "returning");
  return give(rows).length === rows.length - start;
}

function usage(rows, limits) {
  const used = Object.fromEntries(Object.keys(limits).map(pool => [pool, 0]));
  for (const row of rows) used[row.pool] += row.units;
  return used;
}

export function compare(route, { jobs, policy, limits, steps }) {
  if (!["A", "B"].includes(route) || !["priority", "fifo", "fair"].includes(policy)) {
    throw new TypeError("Unknown route or policy");
  }
  const store = new OrcaTasks();
  const parents = [...new Set(jobs.map(job => job.parent))];
  const queue = jobs.map((job, arrival) => {
    store.createTask(job.id, job.parent);
    return { ...job, arrival, parentTurn: arrival };
  });
  let sequence = jobs.length;
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE dispatches(task TEXT PRIMARY KEY, cycle INTEGER NOT NULL);
      CREATE TABLE permits(task TEXT REFERENCES dispatches(task), pool TEXT, units INTEGER NOT NULL,
        PRIMARY KEY(task, pool));`);
    const reserve = db.prepare("INSERT INTO permits VALUES (?, ?, ?)");
    const claim = db.prepare("INSERT INTO dispatches VALUES (?, ?)");
    const held = db.prepare("SELECT * FROM permits");
    const release = db.prepare("DELETE FROM permits WHERE task=?");
    const observed = db.prepare("SELECT task FROM dispatches WHERE cycle=? ORDER BY rowid");

    return steps.map((step, cycle) => {
      for (const id of step.release ?? []) {
        if (release.run(id).changes) store.complete(id);
      }
      for (let grant = 0; grant < (step.budget ?? 1); grant++) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const rows = held.all();
          const used = usage(rows, limits);
          const eligible = queue.filter(job => {
            if (store.tasks.get(job.id).status !== "ready" || step.denied?.includes(job.id) ||
                (step.named !== undefined && step.named !== job.id)) return false;
            if (route === "B") return t3Room(rows, job, limits);
            return Object.entries(job.needs).every(([pool, n]) => used[pool] + n <= limits[pool]);
          });
          const job = route === "B" ? t3Order(eligible, policy, step) : orcaOrder(eligible, parents, policy, step);
          if (!job) {
            db.exec("ROLLBACK");
            break;
          }
          const task = store.tasks.get(job.id);
          localClaim(task, {});
          claim.run(job.id, cycle);
          for (const [pool, units] of Object.entries(job.needs)) reserve.run(job.id, pool, units);
          if (step.conflict?.includes(job.id)) {
            db.exec("ROLLBACK");
            break;
          }
          db.exec("COMMIT");
          task.status = "dispatched";
          if (route === "B") {
            sequence++;
            for (const sibling of queue) if (sibling.parent === task.run_id) sibling.parentTurn = sequence;
          } else {
            parents.push(...parents.splice(parents.indexOf(task.run_id), 1));
          }
        } catch (error) {
          if (db.isTransaction) db.exec("ROLLBACK");
          throw error;
        }
      }
      return { started: observed.all(cycle).map(row => row.task), used: usage(held.all(), limits) };
    });
  } finally {
    db.close();
  }
}

// The A supplement covers one recovering window. B uses T3's source transition.
export function pressure(route, input) {
  let state = { phase: "healthy" };
  return input.map(event => {
    const { kind, nowMs, untilMs, recent, launchedAtMs } = event;
    if (route === "B") {
      state = transition(state, nowMs, { type: kind, until: untilMs, recent, launchedAt: launchedAtMs });
    } else if (kind === "limited") {
      state = { limit: Math.max(1, recent - 2), blockedUntil: untilMs };
    } else if (kind === "success" && launchedAtMs > state.blockedUntil) {
      state.limit++;
    }
    return state.limit ?? null;
  });
}
