import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openDesk } from "./service.mjs";

const ui = new URL(import.meta.resolve("agentkernel-scheduler/workbench"));
const root = import.meta.url;
const pages = new Map([
  ["/", ["text/html", new URL("./index.html", root)]],
  ["/console.js", ["text/javascript", new URL("./console.js", root)]],
  ["/page.css", ["text/css", new URL("./page.css", root)]],
  ["/workbench.js", ["text/javascript", ui]],
  ["/styles.css", ["text/css", new URL("./styles.css", ui)]],
]);

export async function serveDesk(directory, port = 0) {
  const desks = new Map();
  const close = () => {
    for (const desk of desks.values()) desk.close();
    desks.clear();
  };
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'");
    const host = "127.0.0.1:" + server.address().port;
    const fail = status => res.writeHead(status).end();
    if (req.headers.host !== host || req.headers.origin && req.headers.origin !== "http://" + host) return fail(403);
    try {
      const path = req.url.split("?")[0];
      if (req.method === "GET" && pages.has(path)) {
        const [mime, file] = pages.get(path);
        const bytes = await readFile(file);
        res.writeHead(200, { "Content-Type": mime + "; charset=utf-8" }).end(bytes);
        return;
      }
      const desk = desks.get(path);
      if (!desk) return fail(404);
      if (req.method === "POST") {
        if (req.headers["content-type"] !== "application/json" || req.headers.origin !== "http://" + host ||
          req.headers["x-desk-command"] !== "1" || req.headers["x-desk-workspace"] !== desk.workspace) return fail(403);
        const parts = [];
        let size = 0;
        for await (const part of req) {
          size += part.length;
          if (size > 4096) return fail(413);
          parts.push(part);
        }
        const input = JSON.parse(Buffer.concat(parts).toString("utf8"));
        if (Object.keys(input).sort().join() !== "action,id,key,revision") return fail(400);
        await desk.act(input);
      } else if (req.method !== "GET") return fail(405);
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(await desk.read()));
    } catch {
      if (!res.headersSent) fail(409);
      else res.destroy();
    }
  });
  server.once("close", close);
  try {
    desks.set("/desk", openDesk(join(directory, "release.sqlite")));
    desks.set("/desk/json", openDesk(join(directory, "json-lines.sqlite"), "JSON Lines"));
    return await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve(server));
    });
  } catch (error) {
    close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await serveDesk(process.cwd(), Number(process.env.PORT || 3000));
  console.log("AgentKernel  http://127.0.0.1:" + server.address().port);
}
