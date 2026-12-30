import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { serveDesk } from "./server.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const dir = process.cwd();
const service = await serveDesk(dir);
const origin = "http://127.0.0.1:" + service.address().port;
const browser = spawn("google-chrome", ["--headless", "--disable-gpu", "--disable-background-networking",
  "--disable-sync", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--lang=en-US",
  "--user-data-dir=" + join(dir, "chrome-profile"), "--remote-debugging-pipe", "about:blank"],
{ stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] });
const exit = once(browser, "exit");
let sequence = 0, pending = "";
const waiters = new Map();
browser.stdio[4].setEncoding("utf8");
browser.stdio[4].on("data", chunk => {
  pending += chunk;
  const packets = pending.split("\0");
  pending = packets.pop();
  for (const packet of packets) {
    const result = JSON.parse(packet);
    const reply = waiters.get(result.id);
    if (!reply) continue;
    waiters.delete(result.id);
    if (result.error) reply.reject(new Error(result.error.message));
    else reply.resolve(result.result);
  }
});
function call(method, params = {}, sessionId) {
  const id = ++sequence;
  const reply = Promise.withResolvers();
  const timer = setTimeout(() => {
    waiters.delete(id);
    reply.reject(new Error("Timed out waiting for " + method + " #" + id));
  }, 30_000);
  waiters.set(id, reply);
  browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  return reply.promise.finally(() => clearTimeout(timer));
}
async function tab(width, height) {
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
  const run = (command, args) => call(command, args, sessionId);
  await run("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await run("Page.navigate", { url: origin });
  const evaluate = async expression => {
    const result = await run("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
    return result.result.value;
  };
  const query = code => evaluate('(() => {const root = document.querySelector("#desk")?.shadowRoot; return ' + code + '})()');
  const expect = async code => {
    for (let n = 0; n < 160; n++) {
      if (await query(code)) return;
      await delay(40);
    }
    throw new Error("Unmet browser observation: " + code + " " + await query('root?.textContent.slice(0,600)'));
  };
  await expect('root?.querySelector("main[data-revision]") && root.querySelector("link").sheet');
  await evaluate("document.fonts.ready.then(()=>true)");
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  const capture = async name => {
    console.log("Capture", name);
    await run("Page.bringToFront");
    const image = await run("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    writeFileSync(join(process.env.OUT, name + ".png"), Buffer.from(image.data, "base64"));
  };
  const click = selector => query("root.querySelector(" + JSON.stringify(selector) + ").click()");
  const act = async name => {
    const current = await query("root.querySelector('main').dataset.revision");
    console.log("Command", name, "at revision", current);
    await click("[data-action=" + name + "]");
    await expect("root.querySelector('main').dataset.revision !== " + JSON.stringify(current));
  };
  const select = async (name, value) => {
    const changed = await query('(() => { const select = root.querySelector("select.' + name +
      '"); select.value = ' + JSON.stringify(value) +
      '; return select.value !== "" && select.dispatchEvent(new Event("change")); })()');
    assert.equal(changed, true);
  };
  return { click, act, capture, expect, query, select };
}
try {
  const desktop = await tab(1152, 820), mobile = await tab(390, 1090);
  for (const profile of [desktop, mobile]) {
    await profile.expect('root.querySelector("[data-task=review]").ariaPressed === "true"');
    await profile.expect('root.querySelector(".patch .add") && root.querySelector(".patch .remove")');
  }
  await desktop.capture("desktop");
  await mobile.capture("mobile");
  await desktop.query('window.staleAction = root.querySelector("[data-action=approve]"), true');
  await desktop.select("filter", "ready");
  await desktop.expect('root.querySelectorAll("[data-task]").length === 1 && root.querySelector("[data-task=verify]")');
  await desktop.select("filter", "all");
  await desktop.click("[data-task=review]");
  await desktop.act("handoff");
  await mobile.click("[data-action=approve]");
  await mobile.expect('root.querySelector(".notice").textContent.includes("unconfirmed")');
  await mobile.expect('root.querySelector("[data-task=review]").textContent.includes("Jordan")');
  await mobile.act("reject");
  await mobile.act("retry");
  await mobile.act("approve");
  await desktop.click("nav button");
  await desktop.expect('root.querySelector("[data-task=review] .status").textContent === "succeeded"');
  await desktop.click(".tabs button:nth-child(2)");
  assert.deepEqual(await desktop.query('Array.from(root.querySelectorAll(".trail li"), item => item.textContent)'), [
    "Review the export patch assigned to Maya.",
    "Maya received the review request.",
    "Maya handed the task to Jordan.",
    "Jordan returned a decision.",
    "Jordan requested changes.",
    "Jordan retried the task.",
    "Jordan received the review request.",
    "Jordan returned a decision.",
    "Jordan approved the export patch."
  ]);
  await desktop.capture("history");
  await desktop.click("[data-task=verify]");
  await desktop.act("run");
  await desktop.click("[data-task=export]");
  await desktop.act("run");
  await desktop.expect('root.querySelectorAll(".status.success").length === 4');
  await desktop.click(".tabs button:nth-child(2)");
  await desktop.expect('root.querySelector(".trail li")');
  await desktop.capture("completed");
  const snapshot = await (await fetch(origin + "/desk")).json();
  assert.equal(snapshot.tasks.filter(item => item.status === "succeeded").length, 4);
  assert.equal((await fetch(origin + "/desk", { method: "POST", body: "{}" })).status, 403);
  await desktop.select("workspace", "JSON Lines");
  await desktop.expect('root.querySelector("main").dataset.workspace === "JSON Lines" && root.querySelector("[data-action=approve]")');
  await desktop.query("window.staleAction.click(), true");
  await desktop.click("nav button");
  await desktop.expect('root.querySelector("[data-task=review] .status").textContent === "Review"');
  await desktop.capture("workspace");
  await desktop.act("cancel");
  await desktop.expect('root.querySelector("[data-task=review] .status").textContent === "cancelled"');
  await desktop.select("workspace", "CSV export");
  await desktop.expect('root.querySelectorAll(".status.success").length === 4');
  assert.deepEqual(await (await fetch(origin + "/desk")).json(), snapshot);
  await mobile.select("workspace", "JSON Lines");
  await mobile.expect('root.querySelector("main").dataset.workspace === "JSON Lines" && ' +
    'root.querySelector("[data-task=review] .status")?.textContent === "cancelled"');
  await mobile.capture("cancelled");
  const json = await (await fetch(origin + "/desk/json")).json();
  assert.equal(json.tasks.find(item => item.id === "review").status, "cancelled");
  assert.equal(json.tasks.find(item => item.id === "export").status, "blocked");
  writeFileSync(join(process.env.OUT, "second.json"), JSON.stringify(json) + "\n");
  writeFileSync(join(process.env.OUT, "browser.json"), JSON.stringify(snapshot) + "\n");
} finally {
  browser.kill();
  await exit;
  service.close();
}
