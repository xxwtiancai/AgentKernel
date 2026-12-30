import { mountWorkbench } from "./workbench.js";

const routes = new Map([["CSV export", "/desk"], ["JSON Lines", "/desk/json"]]);

async function request(workspace, options = {}) {
  const path = routes.get(workspace);
  if (!path) throw new Error("Unknown workspace");
  const reply = await fetch(path, options);
  if (!reply.ok) throw new Error("Desk operation refused");
  return reply.json();
}

const app = mountWorkbench(document.querySelector("#desk"), {
  workspaces: [...routes.keys()],
  read: workspace => request(workspace),
  act: (command, workspace) => request(workspace, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Desk-Command": "1",
      "X-Desk-Workspace": workspace },
    body: JSON.stringify(command),
  }),
});
window.addEventListener("online", () => app.refresh());
