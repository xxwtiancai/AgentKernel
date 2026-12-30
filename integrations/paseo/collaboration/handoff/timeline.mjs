import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { join } from "node:path";

export function timeline(out) {
  const file = join(out, "timeline.jsonl");
  let seq = 0;
  return (event, fields = {}) => {
    const timestamp = Math.floor(performance.timeOrigin + performance.now());
    const entry = { ...fields, seq: seq + 1, id: randomUUID(), event, timestamp };
    appendFileSync(file, JSON.stringify(entry) + "\n", { flag: seq ? "a" : "wx", mode: 0o600, flush: true });
    seq++;
  };
}
