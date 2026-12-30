import { fork } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { serviceReady } from "agentkernel-scheduler/services";

const mode = process.argv[2];
const instance = process.env.AGENTKERNEL_SERVICE_INSTANCE;
setTimeout(() => process.exit(13), 30000).unref();

let hookPort;
let spawnError;
if (mode === "detached" || mode === "split") {
  const hook = fork(fileURLToPath(import.meta.url), ["hook"], {
    detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const [{ port }] = await once(hook, "message");
  hook.disconnect();
  hook.unref();
  hookPort = port;
}
if (mode === "restricted") {
  try {
    const child = fork(fileURLToPath(import.meta.url), ["exit"], { stdio: "ignore" });
    await once(child, "exit");
  } catch (error) {
    spawnError = error.code;
  }
}
if (mode === "exit") process.exit(0);
if (mode === "detached") {
  serviceReady(hookPort, () => {});
} else {
  let writes = 0;
  const server = createServer((request, response) => {
    if (request.url === "/.well-known/agentkernel") {
      response.setHeader("x-agentkernel-instance", mode === "wrong" ? "other" : instance);
      response.end();
    } else if (mode === "hook" && request.url === "/close") {
      response.end();
      server.close();
    } else if (request.url === "/lose") {
      response.end();
      process.disconnect();
    } else {
      if (request.method === "POST") writes += 1;
      response.end(JSON.stringify({ writes, pid: process.pid, instance, hookPort, spawnError }));
    }
  });
  server.listen(Number(process.argv[3] ?? 0), "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  if (mode === "hook") process.send({ port });
  else if (mode === "silent") process.send({ type: "ready", instance, port });
  else serviceReady(port, () => new Promise(resolve => server.close(resolve)));
}
