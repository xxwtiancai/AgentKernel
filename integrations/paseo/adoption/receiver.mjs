import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [directory, message, expected] = process.argv.slice(2);
if (!/^(?:ak2|l1)-[a-f0-9]{64}$/.test(message)) throw new Error("Invalid review identifier");
const bytes = readFileSync(join(directory, message));
const artifact = createHash("sha256").update(bytes).digest("hex");
if (artifact !== expected) throw new Error("Document changed after admission");
const lines = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trimEnd().split(/\r?\n/);
const seen = new Set();
const duplicates = new Set();
for (const line of lines) {
  if (seen.has(line)) duplicates.add(line);
  seen.add(line);
}
const summary = { lines: lines.length, duplicates: [...duplicates].sort() };
const record = { call: randomUUID(), pid: process.pid, artifact, message, summary };
const encoded = JSON.stringify(record) + "\n";
appendFileSync(join(directory, "reviewer.jsonl"), encoded, { mode: 0o600, flush: true });
process.stdout.write(encoded);
