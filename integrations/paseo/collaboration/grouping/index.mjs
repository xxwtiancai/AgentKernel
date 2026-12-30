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
      "Fix the bug while preserving the other behavior. Do not repeat the faulty line.",
      "Check what your new expression returns when entry.source is an object and the prompt is a command.",
      "Reply with one return statement on one line. Use only the same identifiers and calls, parentheses, !, && or ||.",
      "Do not use tools or include explanations.",
    ].join("\n"),
    review(patchText) {
      const { line } = proposal(patchText);
      return [
        request,
        "Here is the proposed replacement line.",
        line,
        "Write one regression case that exposes the bug. Use two prompts from the same sender.",
        "The first is a concrete slash command. The second is an ordinary message. No provider or mode change occurs.",
        "Predict the correct number of dispatch groups. Reply only with a JSON object.",
        "Use exactly three keys. sender is either human or agent, messages is an array of two strings, and groups is an integer.",
        "Do not use tools or include explanations.",
      ].join("\n");
    },
    grade,
  };
}
