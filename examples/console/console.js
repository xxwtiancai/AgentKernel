import { mountWorkbench } from "./workbench.js";

async function request(options = {}) {
  const reply = await fetch("/desk", options);
  if (!reply.ok) throw new Error("Desk operation refused");
  return reply.json();
}

mountWorkbench(document.querySelector("#desk"), {
  read: () => request(),
  act: command => request({
    method: "POST", headers: { "Content-Type": "application/json", "X-Desk-Command": "1" },
    body: JSON.stringify(command),
  }),
});
