import { constants as fs, readFileSync, writeFileSync } from "node:fs";
import { processTurn } from "./policy.mjs";

const [, , operation, actor, interrupt] = process.argv;
const order = JSON.parse(readFileSync("order.json", "utf8"));
const create = fs.O_WRONLY | fs.O_CREAT | fs.O_EXCL | fs.O_SYNC;
const once = (name, value) => writeFileSync(name, value, { flag: create, mode: 0o600 });
const call = event => writeFileSync("calls.jsonl", JSON.stringify(event) + "\n",
  { flag: fs.O_WRONLY | fs.O_APPEND | fs.O_SYNC });

const response = processTurn(order, operation, actor, {
  open() { call("open"); },
  price({ task, attempt, backend, items }) {
    call("price");
    const cents = items.reduce((total, item) => total + item.units * item.cents, 0);
    once("price.json", JSON.stringify({ task, attempt, backend, cents }));
  },
  persist(result, path) {
    try {
      once(path, JSON.stringify(result));
    } catch (error) {
      if (error.code === "EACCES") call("write-denied");
      throw error;
    }
    if (interrupt === "kill") process.kill(process.pid, "SIGKILL");
  },
  export({ task, currency }, result) {
    call("export");
    once("invoice.txt", [task, currency, (result.cents / 100).toFixed(2)].join(" ") + "\n");
  },
});
console.log(response);
