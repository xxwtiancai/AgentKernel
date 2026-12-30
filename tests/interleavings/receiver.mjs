import { appendFileSync } from "node:fs";

// Preserve each actual receipt, including duplicates. No scheduler import
// or business-key deduplication can conceal a second external write.
process.on("message", ({ file, payload }) => {
  appendFileSync(file, JSON.stringify(payload) + "\n", { flush: true });
  process.send(payload.id);
});
