import { constants as fs, linkSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function decode(bytes, from, to) {
  let row;
  try {
    row = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return;
  }
  if (row?.from !== from || row.to !== to) return;
  const { id, version, replyTo } = row;
  const valid = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/u.test(value);
  if (!valid(id) || (replyTo !== undefined && !valid(replyTo))) return;
  const body = version === undefined ? row.text : version === 1 ? row.body : undefined;
  if (typeof body !== "string" || !body.trim()) return;
  return { id, from, to, body, ...(replyTo && { replyTo }) };
}

export function scan(root, from, to, onAppend) {
  const directory = join(root, "queue", from, to);
  for (const name of readdirSync(directory).sort()) {
    if (!name.endsWith(".json")) continue;
    const file = join(directory, name);
    const isolate = () => renameSync(file, join(root, "quarantine", from, to, name));
    const message = decode(readFileSync(file), from, to);
    if (!message) {
      isolate();
      continue;
    }

    const target = join(root, "inbox", to, from, message.id + ".json");
    const temporary = file + ".part";
    const record = JSON.stringify(message) + "\n";
    writeFileSync(temporary, record, { flag: fs.O_WRONLY | fs.O_SYNC | fs.O_CREAT | fs.O_TRUNC });
    let appended = false;
    try {
      linkSync(temporary, target);
      appended = true;
    } catch (error) {
      if (error.code === "ENOENT") continue;
      if (error.code !== "EEXIST") throw error;
      if (readFileSync(target, "utf8") !== record) {
        isolate();
        continue;
      }
    } finally {
      unlinkSync(temporary);
    }
    if (appended) onAppend(message);
    unlinkSync(file);
  }
}
