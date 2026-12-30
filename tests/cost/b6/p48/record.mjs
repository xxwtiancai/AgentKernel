import { setImmediate as tick } from "node:timers/promises";
import { scenarios } from "./inputs.mjs";
import { create } from "./subject.mjs";

if (process.env.GITHUB_ACTIONS !== "true") throw new Error("Hosted observation required");

async function record(spec, phase) {
  const start = performance.now();
  const events = [];
  const emit = (kind, id, value) => events.push([kind, id, performance.now() - start, value]);
  const subject = create(spec);
  const gate = Promise.withResolvers();
  const fault = new Error("Test callback failed");
  const waiting = new Map();

  function offer(id) {
    emit("offer", id);
    const began = Promise.withResolvers();
    const job = subject.schedule(id[0], async () => {
      emit("start", id);
      began.resolve();
      await gate.promise;
      if (id === spec.fault) {
        emit("end", id, "callback");
        throw fault;
      }
      emit("end", id, "done");
      return "processed:" + id;
    });
    waiting.set(id, job.then(
      result => emit("receipt", id, result),
      error => emit("receipt", id, error === fault ? "callback" : subject.refusal(error)),
    ));
    return began.promise;
  }

  const timer = setTimeout(() => {
    console.error(JSON.stringify({ name: spec.name, phase, events, unfinished: true }));
    process.exit(1);
  }, 5000);
  try {
    await Promise.all(spec.held.map(offer));
    for (const id of spec.arrivals) offer(id);
    if (spec.waitFor) {
      await waiting.get(spec.waitFor);
      offer(spec.afterWait);
    }
    await tick();
    emit("release", "all");
    gate.resolve();
    await Promise.all(waiting.values());
    await tick();
    return { phase, name: spec.name, events, elapsedMs: performance.now() - start };
  } finally {
    clearTimeout(timer);
  }
}

for (const phase of ["cold", "warm"]) {
  for (const spec of scenarios) console.log(JSON.stringify(await record(spec, phase)));
}
