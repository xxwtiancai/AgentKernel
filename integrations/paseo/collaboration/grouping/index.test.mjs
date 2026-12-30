import assert from "node:assert/strict";
import test from "node:test";
import { taskFromSource } from "./index.mjs";
import { assess } from "./predicate.mjs";

const previous = "return !!entry.providerSwitch || !entry.source && isCommand(entry.prompt);";
const fix = "return !!entry.providerSwitch || isCommand(entry.prompt);";
const witness = { sender: "agent", messages: ["/compact", "What changed?"], groups: 2 };
const review = JSON.stringify(witness);
const evaluate = assess(previous);

test("the old boundary fails exactly the two unswitched commands from an agent", () => {
  const result = evaluate(previous, review);
  assert.equal(result.checks, 36);
  assert.equal(result.correct, 34);
  assert.equal(result.passed, false);
  assert.equal(result.reviewPassed, false);
  assert.equal(result.originalGroups, 1);
  assert.equal(result.proposedGroups, 1);
});

test("equivalent return expressions preserve all 36 decisions and split the submitted pair", () => {
  for (const line of [
    fix,
    "return isCommand(entry.prompt) || Boolean(entry.providerSwitch)",
    "return Boolean( entry.providerSwitch || isCommand( entry.prompt ) );",
    "return !(!entry.providerSwitch && !isCommand(entry.prompt));",
    "return Boolean(entry.providerSwitch) || (isCommand(entry.prompt) && !!isCommand(entry.prompt));",
  ]) {
    const result = evaluate(line, review);
    assert.equal(result.passed, true, line);
    assert.equal(result.correct, 36);
    assert.equal(result.originalGroups, 1);
    assert.equal(result.proposedGroups, 2);
  }
});

test("a regression that passes on the broken code cannot establish a fix", () => {
  for (const defect of [
    { sender: "human" }, { sender: "user" }, { sender: null }, { groups: 1 }, { groups: "2" },
    { messages: ["/tmp/a", "hello"] }, { messages: ["//", "hello"] },
    { messages: ["hello", "/command"] }, { messages: ["see /compact", "hello"] },
    { messages: ["/list", "/help"] }, { messages: ["/help", " "] },
    { messages: ["/help"] }, { messages: ["/help", 7] }, { messages: ["/help", "x".repeat(257)] },
    { providerSwitch: {} }, { mode: "other" },
  ]) {
    const result = evaluate(fix, JSON.stringify({ ...witness, ...defect }));
    assert.equal(result.patchPassed, true);
    assert.equal(result.reviewPassed, false);
    assert.equal(result.passed, false);
  }
});

test("one distinguishing example cannot excuse lost provider switches or over-splitting", () => {
  for (const line of [
    "return isCommand(entry.prompt);",
    "return Boolean(entry.providerSwitch || entry.source || isCommand(entry.prompt));",
    "return !!entry.providerSwitch || (!!entry.source && isCommand(entry.prompt));",
  ]) {
    const result = evaluate(line, review);
    assert.equal(result.reviewPassed, true);
    assert.equal(result.patchPassed, false);
    assert.equal(result.passed, false);
    assert.ok(result.correct < 36);
  }
});

test("the grammar rejects extra statements, non-booleans and unevaluated branches", () => {
  for (const bad of [
    "", null, undefined, {}, 73, "x".repeat(4097),
    "return entry.providerSwitch || isCommand(entry.prompt);",
    "return\n!!entry.providerSwitch || isCommand(entry.prompt);",
    "return !!entry.providerSwitch || (isCommand(entry.prompt);",
    "return !!entry.providerSwitch || isCommand(entry.prompt))",
    "return Boolean(entry.source) ? true : false;",
    "return isCommand(entry.prompt) || !entry.source && process.exit(1);",
    "return !entry.source || !!entry.source || unsupported();",
    "return !entry.source || !!entry.source || entry[\"source\"];",
    "return !entry.source || !!entry.source || !!entry.prompt;",
    fix + "\n" + fix, fix + " extra()", fix + "// explanation", fix + ";",
  ]) {
    const result = evaluate(bad, review);
    assert.equal(result.error, "invalid_return", String(bad));
    assert.equal(result.passed, false);
  }
});

test("a single typed fence is accepted, extra prose and duplicate JSON keys are refused", () => {
  const fence = (lang, value) => "\x60\x60\x60" + lang + "\n" + value + "\n\x60\x60\x60";
  assert.equal(evaluate(fence("ts", fix), fence("json", review)).passed, true);
  assert.equal(evaluate("A fix\n" + fence("ts", fix), review).passed, false);
  for (const malformed of [
    "null", "[]", {}, 1, null, "", "{", "x".repeat(4097), review + review, fence("json", review) + "\nNotes",
    '{"groups":1,' + review.slice(1), '{"s\\u0065nder":"human",' + review.slice(1),
  ]) assert.equal(evaluate(fix, malformed).error, "invalid_regression");
});

test("a path can travel as ordinary text, including a quoted JSON-like phrase", () => {
  const example = JSON.stringify({ ...witness, messages: [" \t/custom arg", 'See "/tmp/a": where is it?'] });
  assert.equal(evaluate(fix, example).passed, true);
});

test("the harness refuses the already corrected boundary or an unverified source extract", () => {
  assert.throws(() => assess(fix), /baseline/);
  assert.throws(() => taskFromSource(previous), /digest/);
});
