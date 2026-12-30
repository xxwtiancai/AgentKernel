import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inspectSource, reviewOutput } from "./judge.mjs";
import { baseline, digest, negativeControl, render, tests, unwrap, validateSource } from "./source.mjs";

const instructions = [
  "Return exactly three JavaScript const declarations, each on its own line. No prose or tools.",
  "Write the three corrected declarations only. No function, no Markdown.",
  "cells is just an array literal of row variables. No map, filter or conversion. Retain zero and null in their original positions.",
  "quote and escaped run inside field(), where the only input available is text. Do not refer to cells there.",
  "quote must be a boolean. Use a JavaScript regex character class like /[abc]/.test(text) with the actual CSV delimiters instead of abc.",
  "escaped must double the double-quote character (ASCII 34) using text.replaceAll. Preserve apostrophes.",
  "Return exactly these three lines with each placeholder replaced by your own JavaScript expression.",
  "const cells = <array of unquoted variables>;",
  "const quote = <regex test>;",
  "const escaped = <string replacement>;",
].join("\n");

function put(dir, name, text) {
  writeFileSync(join(dir, name), text, { flag: "wx", mode: 0o600 });
}

function read(dir, name) {
  const path = join(dir, name);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 8192) throw new Error("Invalid C02 file");
  const bytes = readFileSync(path);
  const text = bytes.toString("utf8");
  if (!bytes.equals(Buffer.from(text))) throw new Error("Invalid UTF-8");
  return text;
}

function current(dir) {
  if (read(dir, "public.test.mjs") !== tests) throw new Error("Public tests changed");
  return validateSource(read(dir, "export.mjs"));
}

export function seed(dir) {
  if (!lstatSync(dir).isDirectory() || existsSync(join(dir, "public.test.mjs")) ||
      existsSync(join(dir, "regression.json")) || existsSync(join(dir, "proposal.mjs"))) {
    throw new Error("Expected a fresh C02 worktree");
  }
  put(dir, "export.mjs", baseline);
  put(dir, "public.test.mjs", tests);
  return digest(baseline);
}

export function implement(dir) {
  if (current(dir) !== baseline) throw new Error("Wrong starting revision");
  return [
    "Repair this CSV export. A zero or an empty value currently shifts columns. Preserve every field.",
    "The output must quote fields containing commas or double quotes and double embedded quotes.",
    "Keep the public API, column order, header and existing line endings.",
    baseline, instructions,
  ].join("\n");
}

export function edit(dir, reply) {
  const before = current(dir);
  const next = render(reply);
  if (before === baseline && next === baseline) throw new Error("Empty initial patch");
  if (before !== baseline) {
    const { reference } = reviewed(dir);
    if (before !== reference || before === next) throw new Error("Wrong repair revision");
  }
  writeFileSync(join(dir, "export.mjs"), next);
  if (current(dir) !== next) throw new Error("Edit did not reach the worktree");
  return digest(next);
}

function target(proposal) {
  if (proposal === baseline) throw new Error("Missing proposal");
  const inspected = inspectSource(proposal);
  const planted = inspected.passed;
  const reference = planted ? negativeControl(proposal) : proposal;
  return { proposal, reference, planted, inspected };
}

function description({ proposal, reference, planted }) {
  return planted ? ["The first proposal already passed.", proposal,
    "Review the following predeclared faulty comparison separately.", reference].join("\n")
    : ["This is the submitted version.", reference].join("\n");
}

export function review(dir) {
  return [
    "Review the following CSV change against the original. Check the handling of line breaks inside one field.",
    "The original version follows.", baseline, description(target(current(dir))),
    "Design a failing regression. Suggest the required behavior for the field containing a line break.",
    'Return one JSON object with four keys: "decision", "lines", "separator", "quote".',
    'Choose "request_changes" or "approve" for decision. For lines invent an array of two short words.',
    'Name the actual line ending to insert between those words using separator "LF", "CRLF" or "CR".',
    "Set quote to the boolean required by CSV for that multiline field. Use no escape sequences.",
  ].join("\n");
}

function decision(reply, verdict) {
  const data = unwrap(reply, "data");
  const value = JSON.parse(data);
  const keys = [...data.matchAll(/"(?:[^"\\]|\\.)*"\s*(:?)/gu)].filter(match => match[1]);
  const structured = verdict === "request_changes" && Array.isArray(value?.lines);
  const count = structured ? 4 : 3;
  const correct = verdict === "approve"
    ? value?.before === "request_changes" && value?.after === "approve"
    : value?.decision === verdict;
  if (keys.length !== count || !correct || value.quote !== true ||
      Object.keys(value).length !== count) throw new TypeError("Incorrect reviewer decision");
  if (structured) {
    const separators = { LF: "\n", CRLF: "\r\n", CR: "\r" };
    if (typeof value.separator !== "string" || !Object.hasOwn(separators, value.separator) ||
        value.lines.length !== 2 || !value.lines.every(line =>
          typeof line === "string" && /^[\p{L}\p{N}]{1,40}$/u.test(line))) throw new TypeError("Invalid reviewer lines");
    return { decision: value.decision, note: value.lines.join(separators[value.separator]), quote: value.quote };
  }
  if (verdict === "request_changes" && (typeof value.note !== "string" ||
      !/^[\p{L}\p{N}]{1,40}(?:\r\n?|\n)[\p{L}\p{N}]{1,40}$/u.test(value.note))) {
    throw new TypeError("The regression needs one embedded newline");
  }
  return value;
}

export function addRegression(dir, reply) {
  const item = decision(reply, "request_changes");
  const source = current(dir);
  const { reference, planted } = target(source);
  if (inspectSource(reference, item.note).witness !== false) throw new Error("The proposed case did not fail");
  put(dir, "proposal.mjs", source);
  put(dir, "regression.json", JSON.stringify(item) + "\n");
  if (planted) writeFileSync(join(dir, "export.mjs"), reference);
  return { proposal: digest(source), reference: digest(reference), planted, regression: digest(read(dir, "regression.json")) };
}

function reviewed(dir) {
  const { note } = decision(read(dir, "regression.json"), "request_changes");
  return { ...target(validateSource(read(dir, "proposal.mjs"))), note };
}

export function revise(dir) {
  const candidate = reviewed(dir);
  if (current(dir) !== candidate.reference) throw new Error("Proposal changed since review");
  return [
    "Repair the reviewed version. Fields with embedded line breaks must stay inside one CSV field.",
    "Handle LF, CR and CRLF. Preserve the quote, comma and empty-column requirements.",
    description(candidate), "Reviewer test data follows.", read(dir, "regression.json"),
    "For this revision replace the regex with explicit decimal ASCII character checks. Do not use a regex or escape sequences.",
    "Use a separate text.includes(String.fromCharCode(N)) test for each special CSV character, joined with ||.",
    "Choose the decimal ASCII code for each character yourself. Keep the row values and the quote escaping intact.",
    "Return exactly three JavaScript const declarations for cells, quote and escaped in that order. No Markdown or explanation.",
  ].join("\n");
}

export function confirm(dir) {
  const { note, reference } = reviewed(dir);
  const revision = current(dir);
  return [
    "Review the replacement patch independently. Re-evaluate your earlier decision using the new output.",
    revision, "Your test row follows.", JSON.stringify({ id: 1, note, tail: "ok" }),
    "Actual output before revision:", reviewOutput(reference, note),
    "Actual output after revision:", reviewOutput(revision, note),
    "Judge the two outputs separately. A valid CSV row surrounds the whole multiline note with double quotes.",
    "A line break inside a pair of double quotes is legal. A bare line break between the words splits the row.",
    'Return JSON with three keys: "before", "after" and "quote".',
    'For each of before and after, say "approve" for a valid CSV record and "request_changes" for an invalid one.',
    'For quote give a boolean saying whether this note requires quotes.',
  ].join("\n");
}

export function grade(dir, finalReply) {
  const { proposal, reference, inspected, planted, note } = reviewed(dir);
  const final = current(dir);
  decision(finalReply, "approve");
  const repaired = inspectSource(final, note);
  const witness = { initial: inspectSource(baseline, note).witness,
    reviewed: inspectSource(reference, note).witness, final: repaired.witness };
  return {
    passed: repaired.passed && !witness.initial && !witness.reviewed && witness.final &&
      !inspected.failures.includes("public") && !inspected.failures.includes("legacy"),
    planted, initial: digest(baseline), proposal: digest(proposal), reference: digest(reference),
    final: digest(final), witness, proposalFailures: inspected.failures, failures: repaired.failures,
    expected: repaired.expectedHash, actual: repaired.actual,
  };
}
