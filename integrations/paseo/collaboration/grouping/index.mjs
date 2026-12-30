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
        "Design a regression case that fails against the original and passes with the replacement.",
        "Choose the sender that originally suffered the bug. Use two different prompts from that same sender.",
        "The first is a concrete slash command. The second is an ordinary message. No provider or mode change occurs.",
        "Count the batches required to deliver both messages safely. Use the corrected behavior for that count.",
        'Reply only with valid JSON. The keys are "sender" (string "human" or "agent"), "messages" (two strings), and "groups" (integer).',
        "Do not use tools or include explanations.",
      ].join("\n");
    },
    grade,
  };
}
