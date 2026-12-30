import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";

const [, , path, input] = process.argv;
const record = JSON.parse(input);
record.digest = createHash("sha256").update(record.text).digest("hex");
appendFileSync(path, JSON.stringify(record) + "\n", { flush: true });
