import { implement, review, takeCalls, originalFailure } from "./business.mjs";

const [, , side, inputs] = process.argv;
const { run } = await import(side === "candidate" ? "./candidate.mjs" : "./native.mjs");
const rows = [];
for (const input of JSON.parse(inputs)) {
  const start = process.hrtime.bigint();
  let result;
  try {
    let value;
    switch (side) {
      case "equivalent":
        value = await implement(input).then(review);
        break;
      case "missing":
        value = await implement(input);
        break;
      case "extra":
        value = await run(input);
        await run(input);
        break;
      case "wrong-input":
        await implement(input);
        value = await review(input);
        break;
      case "denied": throw new Error("denied");
      case "unknown":
        value = { status: "unknown" };
        break;
      case "lost-error":
        value = await run(input).catch(() => { throw new Error("Failure replaced"); });
        break;
      default: value = await run(input);
    }
    result = { value };
  } catch (error) {
    const original = originalFailure();
    result = {
      error: original?.name,
      propagated: !!original && (error === original || error?.cause === original),
    };
  }
  const elapsedNs = Number(process.hrtime.bigint() - start);
  rows.push({ calls: takeCalls(), result, elapsedNs });
}
if (side === "swapped") [rows[0].result, rows[1].result] = [rows[1].result, rows[0].result];
process.once("beforeExit", () => {
  console.log(JSON.stringify({ rows, lateCalls: takeCalls(), maxRSSKiB: process.resourceUsage().maxRSS }));
});
