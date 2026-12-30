import { createHash } from "node:crypto";

export const target = { environmentId: "ssh-summary", instance: "private-loopback", pairGeneration: 1 };
export const scenarios = ["normal", "lost-1", "lost-2", "lost-3"];
export const races = ["before-1", "before-2", "before-3", "during-1", "during-2", "during-3"];
export const operation = task => ({
  scope: "books", principal: "statement", provider: "payments", project: "daily",
  task, attempt: "first", session: "accounts", requestId: "report-" + task,
  target, inputDigest: "8575281a259ea8cbd67ba954138cd11b4553be7a29d57e8f49761937a2f0fc94",
});
export const authority = (operation, generation) => ({
  operation, authorized: true, connectionGeneration: generation, retryAuthorized: false, writerFenced: false,
});
export const hash = bytes => createHash("sha256").update(bytes).digest("hex");
