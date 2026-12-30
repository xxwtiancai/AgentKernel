import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openChannel, reviewFacts } from "./channel.mjs";

// Paseo starts its plugins before restoring the queue. There may be no live
// request and no connection from the original sender when admission runs.
export function admitReviewBatch(batch, runtime, home, serverId, instance) {
  const plugin = "ak-review";
  if (!runtime?.catalog().some(entry => entry.id === plugin) || !serverId || !instance) return false;
  const settings = join(home, "plugin-settings", plugin, "installation.json");
  const binding = JSON.parse(readFileSync(settings, "utf8"));
  const id = binding?.values?.id;
  if (binding?.version !== 1 || typeof id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) return false;
  const scope = createHash("sha256").update(JSON.stringify([serverId, id])).digest("hex");
  const channel = openChannel(join(home, "plugin-data", plugin), scope);
  try {
    return channel.admit(batch, reviewFacts("@host", batch.recipientId, instance));
  } finally {
    channel.close();
  }
}
