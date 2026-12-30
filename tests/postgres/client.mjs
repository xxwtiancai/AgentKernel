import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

// The runner already has libpq. Keep actual extended-protocol parameters
// and transactions on one connection without adding an SDK dependency.
export async function connect() {
  if (process.env.GITHUB_ACTIONS !== "true") throw new Error("Actions transport only");
  const child = spawn("python3", ["-I", fileURLToPath(new URL("./libpq.py", import.meta.url))], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { PATH: process.env.PATH, PGHOST: process.env.PGHOST, PGUSER: "postgres",
      PGDATABASE: "postgres", PGCLIENTENCODING: "UTF8", GITHUB_ACTIONS: "true" },
  });
  const pending = [];
  const exited = once(child, "close");
  let closed = false;
  function failed(error) {
    closed = true;
    for (const item of pending.splice(0)) item.reject(error);
  }
  child.stdin.on("error", failed);
  child.once("close", () => failed(new Error("Closed test connection")));
  createInterface({ input: child.stdout }).on("line", line => {
    const { resolve, reject } = pending.shift();
    const result = JSON.parse(line);
    if (result.error) reject(Object.assign(new Error(result.message), { code: result.error }));
    else resolve(result);
  });
  return {
    async query(sql, params = []) {
      if (closed) throw new Error("Closed test connection");
      if ([sql, ...params].some(v => typeof v === "string" && v.includes("\0"))) {
        throw new TypeError("NUL in PostgreSQL text");
      }
      const request = JSON.stringify({ sql, params });
      return new Promise((resolve, reject) => {
        pending.push({ resolve, reject });
        child.stdin.write(request + "\n");
      });
    },
    async end() {
      closed = true;
      child.stdin.end();
      const [code] = await exited;
      if (code !== 0) throw new Error("PostgreSQL test transport exited unsuccessfully");
    },
  };
}
