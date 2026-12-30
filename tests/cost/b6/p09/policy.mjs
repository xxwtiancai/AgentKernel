import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const load = path => existsSync(path) ? readFileSync(path, "utf8") : null;
const claim = (path, name) => writeFileSync(path, name, { flag: "wx", mode: 0o600 });
const ack = "receipts/settled.json";

// The host serializes one delegated order, authenticates callers and supplies the business callbacks.
export function processTurn(order, operation, actor, work) {
  const { owner, backend } = order;
  const holder = load("slot"), workspace = load("workspace");
  if (operation === "begin" && actor === owner && !workspace && !holder) {
    claim("workspace", owner);
    claim("slot", owner);
    work.open();
    return "running";
  }
  if (operation === "resume" && actor === owner && load("invoice.txt")) return "duplicate";
  if (workspace !== owner) return "denied";
  if (operation === "yield" && actor === owner && holder === owner) {
    unlinkSync("slot");
    return "waiting";
  }
  if (operation === "child" && actor === backend) {
    if (holder || load("price.json")) return "busy";
    claim("slot", backend);
    work.price(order);
    return settle(order, work);
  }
  if (operation === "repair" && actor === backend && holder === backend) return settle(order, work);
  if (operation !== "resume" || actor !== owner) return "denied";
  const report = load("price.json");
  if (!report || holder || load(ack) !== report) return "waiting";
  claim("slot", owner);
  work.export(order, JSON.parse(report));
  unlinkSync("slot");
  unlinkSync("workspace");
  return "done";
}

function settle(order, work) {
  const result = JSON.parse(load("price.json"));
  if (result.task !== order.task || result.attempt !== order.attempt || result.backend !== order.backend) {
    return "denied";
  }
  try {
    work.persist(result, ack);
  } catch (error) {
    if (error.code === "EACCES") return "unknown";
    if (error.code !== "EEXIST") throw error;
  }
  if (!isDeepStrictEqual(JSON.parse(load(ack)), result)) return "denied";
  unlinkSync("slot");
  return "settled";
}
