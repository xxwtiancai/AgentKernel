import { performance } from "node:perf_hooks";
import { cases, judge } from "./cases.mjs";

const routes = process.argv.slice(2);
if (!routes.length) throw new Error("Supply the routes to compare");
const subjects = await Promise.all(routes.map(async route => [route, (await import(`./${route}.mjs`)).run]));
for (let round = 0; round < 6; round++) {
  for (const [route, run] of subjects) {
    const inputs = cases.map(({ name, input }) => ({ name, input: structuredClone(input) }));
    const start = performance.now();
    const traces = inputs.map(({ name, input }) => ({ name, observations: run(input) }));
    const elapsedMs = performance.now() - start;
    console.log(JSON.stringify({ route, round, elapsedMs, processRss: process.memoryUsage().rss, traces }));
    judge(traces);
  }
  subjects.reverse();
}
