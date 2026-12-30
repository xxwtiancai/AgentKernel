import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { verifyClaude } from "../claude/receipt.mjs";
import { ForegroundReview } from "./claude.mjs";

const hash = text => createHash("sha256").update(text).digest("hex");
const initial = { type: "system", subtype: "init", tools: [], mcp_servers: [],
  model: "qwen3:4b-instruct-2507-q4_K_M", claude_code_version: "2.1.150", session_id: "session" };
const message = text => ({ content: [{ type: "text", text }] });
const question = { type: "user", uuid: "question", message: message("review") };
const replay = { ...question, isReplay: true, session_id: "session" };
const answer = { type: "assistant", uuid: "answer", session_id: "session",
  message: { id: "assistant", ...message("needs revision") } };
const result = { type: "result", uuid: "done", session_id: "session", subtype: "success",
  is_error: false, result: "needs revision" };
const args = [process.execPath, "--tools=", "--strict-mcp-config"];

function start() {
  const frames = [];
  const review = new ForegroundReview("agent", row => frames.push(row));
  review.spawn(42, args, process.execPath);
  review.input(42, "turn", "queued", question);
  return { review, frames };
}

test("Paseo 0.22.4 rejects unsafe Claude arguments before forwarding input", () => {
  for (const argv of [args.slice(1), args.slice(0, 2), [args[0], "--tools=Bash", args[2]],
      [...args, "--tools", "Bash"], [...args, "--dangerously-skip-permissions"]]) {
    const frames = [];
    const review = new ForegroundReview("agent", row => frames.push(row));
    assert.throws(() => review.spawn(42, argv, process.execPath), Error);
    assert.deepEqual(frames.map(row => row.step), ["violation"]);
  }
});

test("Paseo 0.22.4 binds two distinct review turns on one foreground process to the shared receipt judge", () => {
  const { review, frames } = start();
  for (const event of [initial, replay, answer, result]) review.observe(42, "turn", event);
  const previous = verifyClaude(frames, { agent: "agent", client: "queued",
    input: hash("review"), output: hash("needs revision") });
  assert.equal(previous.uuid, question.uuid);
  frames.length = 0;
  const next = { ...replay, uuid: "edited", message: message("revised") };
  review.input(42, "next", "queued2", next);
  review.observe(42, "next", next);
  review.observe(42, "next", { ...answer, uuid: "confirmation",
    message: { id: "assistant2", ...message("accepted") } });
  review.observe(42, "next", { ...result, uuid: "done2", result: "accepted" });
  const proof = verifyClaude(frames, { agent: "agent", client: "queued2",
    input: hash("revised"), output: hash("accepted"), previous });
  assert.equal(proof.uuid, "edited");
  assert.equal(proof.session, previous.session);
});

for (const [label, send] of Object.entries({
  "second launch": r => r.spawn(43),
  "overlapping question": r => r.input(42, "next", "queued2", question),
  "different child": r => r.observe(43, "turn", replay),
  "different foreground turn": r => r.observe(42, "other", replay),
  "different session": r => r.observe(42, "turn", { ...replay, session_id: "other" }),
  "foreign prompt": r => r.observe(42, "turn", { ...replay, uuid: "other" }),
  "substituted text": r => r.observe(42, "turn", { ...replay, message: message("other") }),
  "ordinary user message": r => r.observe(42, "turn", { ...replay, isReplay: false }),
  "no replay": r => r.observe(42, "turn", answer),
  "unexpected extra init": r => r.observe(42, "turn", initial),
  "tool activity": r => r.observe(42, "turn", { type: "tool_progress" }),
  "duplicate replay": r => { r.observe(42, "turn", replay); r.observe(42, "turn", replay); },
  "unrelated assistant": r => {
    r.observe(42, "turn", replay);
    r.observe(42, "turn", { ...answer, parent_tool_use_id: "tool" });
  },
  "result mismatch": r => {
    for (const event of [replay, answer, { ...result, result: "other" }]) r.observe(42, "turn", event);
  },
})) {
  test("Paseo 0.22.4 rejects " + label + " before recording success", () => {
    const { review, frames } = start();
    review.observe(42, "turn", initial);
    assert.throws(() => send(review), Error);
    assert.equal(frames.at(-1).step, "violation");
    assert.equal(frames.some(row => row.step === "result"), false);
  });
}
