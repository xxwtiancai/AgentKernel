import { readFileSync } from "node:fs";
import { exportRows } from "./export.mjs";

const input = JSON.parse(readFileSync(0, "utf8"));
for (const rows of input) {
  const output = exportRows(rows);
  if (typeof output !== "string") throw new TypeError("Expected UTF-8 CSV text");
  console.log(Buffer.from(output).toString("base64"));
}
