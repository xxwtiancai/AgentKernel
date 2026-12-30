import { appendFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";

const [, , path, input] = process.argv;
const record = JSON.parse(input);
record.callId = randomUUID();
record.digest = createHash("sha256").update(record.text).digest("hex");
appendFileSync(path, JSON.stringify(record) + "\n", { flush: true });
