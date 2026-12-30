// Serve only the assembled playground. No file lookup or command execution
// is exposed to HTTP clients. The same document also works offline.
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";

const read = name => readFile(new URL(name, import.meta.url), "utf8");
const core = await read("../../packages/scheduler/scheduler.js");
const template = await read("index.html");
const page = template.replace('import { Scheduler } from "../../packages/scheduler/scheduler.js";', () => core);

if (process.argv[2] === "--build") {
  await writeFile(process.argv[3], page);
} else {
  const port = Number(process.env.PORT || 3000);
  createServer((req, res) => {
    if (req.url !== "/" && req.url !== "/index.html") {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(page);
  }).listen(port, "127.0.0.1", () => console.log("Queue lab → http://127.0.0.1:" + port));
}
