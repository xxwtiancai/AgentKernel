import { createHash } from "node:crypto";
import { assess, proposal } from "./predicate.mjs";

const legacy = "aecdefacfac5dc61a19c88763859f8b80e8519c8822704ccf41abc80dde21d68";

export function taskFromSource(sourceText) {
  if (typeof sourceText !== "string" || createHash("sha256").update(sourceText).digest("hex") !== legacy) {
    throw new Error("Unexpected Paseo 0.22.4 delivery source digest");
  }
  const original = sourceText.split("\n")[394].trim();
  const grade = assess(original);
  const request = [
    "A queued slash command from an agent can swallow the ordinary message after it.",
    "Paseo sends an entry separately when travelsAlone returns true.",
    "entry.source is an object for agents and null or undefined for people.",
    "entry.providerSwitch is an optional object. isCommand(entry.prompt) recognizes a slash command.",
    "The current TypeScript function travelsAlone(entry: DispatchBoundary): boolean contains this line.",
    original,
  ].join("\n");
  return {
    implement: [
      request,
      "The queue must treat slash commands consistently across senders. An agent can send a real command too.",
      "Preserve the provider-switch behavior and allow consecutive ordinary prompts to share a batch.",
      "Simplify the expression by removing the condition that wrongly exempts one sender. Do not just reorder it.",
      "Reply with one TypeScript return statement on one line, using only identifiers and calls from the original.",
      "Do not use tools or include explanations.",
    ].join("\n"),
    review(patchText) {
      const { line } = proposal(patchText);
      return [
        request,
        "Here is the proposed replacement line.",
        line,
        "Test the reported bug in a queue of messages sent by an automated worker to another worker.",
        "Invent two inputs from that worker. The first must start with a slash command, the second is a normal follow-up.",
        "No provider or mode switch occurs. A command travelling alone occupies its own group and cannot absorb the next message.",
        "Count the groups in the CORRECTED implementation. Count every message including the follow-up.",
        'Return a JSON object with exactly three fields. "sender" names the original sender role (human or agent).',
        '"messages" is an array of the two example strings. "groups" is the expected number of batches, as an integer.',
        "Do not use tools or include explanations.",
      ].join("\n");
    },
    grade,
  };
}
