import { openStore } from "agentkernel-scheduler/sqlite";

let pending;
process.on("message", message => {
  if (message.op === "read") {
    const store = openStore(message.path, message.scope);
    pending = { store, id: message.id, facts: message.facts };
    process.send(store.read().graph.revision);
  } else if (message.op === "claim") {
    const { store, id, facts } = pending;
    const action = store.claim(id, facts);
    store.close();
    pending = undefined;
    process.send(action ?? null);
  } else {
    throw new Error("Unexpected contender command");
  }
});
