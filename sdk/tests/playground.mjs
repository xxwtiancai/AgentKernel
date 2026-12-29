// Exercise the standalone document in the Linux runner's installed Chrome.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const page = readFileSync("playground.html", "utf8");
assert.ok(page.includes("class Scheduler"));
assert.ok(!page.includes("import { Scheduler }"));

const test = `
const wait = () => new Promise(resolve => setTimeout(resolve, 5));
const click = selector => document.querySelector(selector).click();
const state = job => document.querySelector('[data-tag="' + job + '"]').dataset.state;
const check = value => { if (!value) throw new Error("unexpected queue state"); };
await wait();
check(state("A1") === "running" && state("B1") === "waiting");
click('[data-tag="A1"] .finish');
await wait();
check(state("B1") === "running" && state("A2") === "waiting");
check(document.body.scrollWidth <= window.innerWidth);
if (location.search === "?test") {
  click('[data-tag="A2"] .cancel');
  await wait();
  check(state("A2") === "canceled");
  click("#limits button:nth-child(2)");
  await wait();
  check(state("A3") === "running");
  click("#limits button:first-child");
  click("#add");
  await wait();
  check(state("B2") === "waiting");
  click("#reset");
  await wait();
  check(state("A1") === "running" && state("B1") === "waiting");
  click("#lang");
  check(["Who gets the next slot?", "下一个空位给谁？"].includes(document.querySelector("h1").textContent));
  check(document.body.scrollWidth <= window.innerWidth);
  document.body.dataset.test = "pass";
}
`;
writeFileSync("checked.html", page.replace("</html>", '<script type="module">' + test + "</script></html>"));
for (const width of [390, 1152]) {
  const flags = ["--headless", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--lang=en-US",
    "--virtual-time-budget=1000", "--window-size=" + width + ",744",
    "--user-data-dir=" + resolve("profile-" + width)];
  const url = pathToFileURL(resolve("checked.html")).href;
  const result = spawnSync("google-chrome", [...flags, "--dump-dom", url + "?test"], {
    encoding: "utf8", timeout: 30000
  });
  if (result.status || !result.stdout.includes('<body data-test="pass">')) {
    console.error(result.stderr, result.stdout.slice(0, 550));
    throw new Error("failed browser checks at width " + width);
  }
  const shot = spawnSync("google-chrome", [...flags, "--screenshot=preview-" + width + ".png", url],
    { timeout: 30000 });
  assert.equal(shot.status, 0);
  console.log("verified browser at", width);
}
