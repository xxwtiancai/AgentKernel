import { DatabaseSync } from "node:sqlite";
import { openStore, sqlite, transaction, type DomainStore } from "agentkernel-scheduler/sqlite";
import { createTeam, type Domain, type DomainEvent, type Facts } from "agentkernel-scheduler/v2";

const db = new DatabaseSync(":memory:");
const store: DomainStore = openStore(db, "test");
const host: Facts = {
  mode: "L2", namespace: "sdk", principal: "@host", instance: "process",
  generation: 1, policy: "default", authorized: true, nowMs: 1, capacity: 1, targets: {},
};
const tick: DomainEvent = { schema: 2, scope: "test", id: "one", actor: "@host", fact: { kind: "tick" } };
try {
  const revision: number = transaction(db, () => store.apply(tick, host, 0).next.graph.revision);
  const restored: Domain = store.recover(host);
  if (revision !== 1 || restored.graph.revision !== revision || store.history(host).length !== 0) {
    throw new Error("The committed tick was not recovered");
  }
  if (store.claim("absent", host) !== undefined) throw new Error("Unexpected claim");
} finally {
  store.close();
  db.close();
}

const options = { agents: { edit: (input: string) => input.trim() }, store: sqlite("team-types.sqlite") };
const team = createTeam(options);
const handle = await team.delegate({ to: "edit", input: " patch ", key: "item" });
const value: string = await handle.result();
team.close();
const reopened = createTeam(options);
try {
  if (value !== "patch" || await reopened.handle(handle.id).result() !== value) {
    throw new Error("The reopened team lost its result");
  }
} finally {
  reopened.close();
}

function invalidCalls() {
  // @ts-expect-error A promise cannot commit in a synchronous transaction.
  transaction(db, async () => 1);
  // @ts-expect-error A transaction callback must finish before it returns in every branch.
  transaction(db, () => db.isTransaction ? 1 : Promise.resolve(2));
  // @ts-expect-error A connection must also expose transaction state and prepared statements.
  openStore({ exec() {} }, "test");
  // @ts-expect-error A local driver descriptor cannot substitute for a host connection.
  openStore(sqlite("host.sqlite"), "test");
  // @ts-expect-error A host store cannot be used as a team checkpoint descriptor.
  createTeam({ ...options, store });
  // @ts-expect-error A claim needs authenticated host facts.
  store.claim("request");
  // @ts-expect-error A legacy event cannot update a v2 store.
  store.apply({ ...tick, schema: 1 }, host);
}
