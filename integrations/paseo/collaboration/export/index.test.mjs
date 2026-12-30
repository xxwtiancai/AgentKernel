import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { addRegression, confirm, edit, grade, implement, review, revise, seed } from "./index.mjs";
import { inspectSource } from "./judge.mjs";

const first = String.raw`const cells = [id, note, tail];
const quote = /[",]/.test(text);
const escaped = text.replace(/"/g, '""');`;
const fix = first.replace('[",]', '[",\\r\\n]');
const request = JSON.stringify({ decision: "request_changes", note: "blue\nsky", quote: true });
const approval = JSON.stringify({ before: "request_changes", after: "approve", quote: true });
const read = (dir, name = "export.mjs") => readFileSync(join(dir, name), "utf8");

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "csv-controls-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = seed(dir);
  assert.match(base, /^[0-9a-f]{64}$/);
  return dir;
}

test("C02 detects the original bug and preserves simple output", t => {
  const dir = fixture(t);
  const before = inspectSource(read(dir));
  assert.equal(before.passed, false);
  assert.ok(before.failures.includes("public"));
  assert.ok(!before.failures.includes("legacy"));
  assert.ok(implement(dir).includes(read(dir)));
  assert.throws(() => seed(dir));
});

test("A candidate that ignores the last column fails literal byte checks", t => {
  const dir = fixture(t);
  edit(dir, fix.replace("note, tail", "note"));
  const result = inspectSource(read(dir));
  assert.ok(result.failures.includes("public"));
  assert.ok(result.failures.includes("legacy"));
});

test("Reject raw calls, arbitrary regular expressions, extra statements and changed fixtures", t => {
  const dir = fixture(t);
  const original = read(dir);
  for (const malicious of [
    first + "\nprocess.exit(0);", first.replace("tail", "process.env.KEY"),
    first.replace('[",]', "(a+)+"), first.replace("text.replace", "globalThis.replace"),
    first.replace("quote =", "quote = process.exit(1) ||"), first.replace("tail", "tail/*"),
    first.replace("id", "id||eval('')"), first.replace("quote =", "quote = true; //"),
    first.replace("text.replace", "text\n.replace"),
  ]) {
    assert.throws(() => edit(dir, malicious));
    assert.equal(read(dir), original);
  }
  writeFileSync(join(dir, "export.mjs"), original + "\nprocess.exit(0);");
  assert.throws(() => review(dir));
  assert.throws(() => inspectSource(read(dir)));
});

test("A newline case must supply two lines of data and identify the missing quoting", t => {
  const dir = fixture(t);
  edit(dir, first);
  for (const altered of [
    { note: "hello" }, { note: "\n" }, { note: "a\n" }, { note: "a\nb\nc" }, { note: "line\\nbreak" },
    { note: "a,\nb" }, { decision: "approve" }, { quote: false }, { extra: true },
  ]) assert.throws(() => addRegression(dir, JSON.stringify({ ...JSON.parse(request), ...altered })));
  assert.throws(() => addRegression(dir, request.replace("{", '{"note":"a\\nb",')));
  assert.throws(() => addRegression(dir, request + ";"));
  assert.throws(() => addRegression(dir, approval));
});

test("A regex matching literal backslashes instead of line breaks cannot be installed", t => {
  const dir = fixture(t);
  edit(dir, first);
  addRegression(dir, request);
  const before = read(dir);
  assert.throws(() => edit(dir, first.replace('[",]', '[",\\\\r\\\\n]')), /Invalid field expression/);
  assert.equal(read(dir), before);
});

test("Decimal character tests can express line endings without evaluating a supplied expression", t => {
  const dir = fixture(t);
  edit(dir, first);
  addRegression(dir, request);
  const generic = parts => first.replace('/[",]/.test(text)', parts.map(n =>
    "text.includes(String.fromCharCode(" + n + "))").join(" || "));
  for (const parts of [[256], [-1], ["10,13"], ["1+2"], ["0xD"], ["process.exit()"], ["010"]]) {
    assert.throws(() => edit(dir, generic(parts)), /Invalid field expression/);
  }
  edit(dir, generic([34, 10, 13, 44]));
  assert.equal(grade(dir, approval).passed, true);
});

test("A pair of decimal quote constants is valid but computed replacements stay outside the grammar", t => {
  const dir = fixture(t);
  const value = "String.fromCharCode(34)";
  const replacement = rhs => fix.replace(/text\.replace.*;/u, () => "text.replaceAll(" + value + ", " + rhs + ");");
  for (const invalid of ["process.exit()", value + ".repeat(2)", value + "+process.exit()", value + "+" + value + "+text"]) {
    assert.throws(() => edit(dir, replacement(invalid)), /Invalid field expression/);
  }
  edit(dir, replacement(value + " + " + value));
  assert.equal(inspectSource(read(dir)).passed, true);
});

test("The reviewer must choose an actual CSV line separator and two nonempty lines", t => {
  const dir = fixture(t);
  edit(dir, first);
  const witness = { decision: "request_changes", quote: true, lines: ["tea", "cup"], separator: "CRLF" };
  for (const change of [
    { separator: "\\n" }, { separator: "space" }, { quote: false }, { decision: "approve" },
    { lines: ["only"] }, { lines: ["", "x"] }, { lines: ["a", "b", "c"] },
    { lines: ["a,b", "c"] }, { note: "a\nb" }, { lines: [true, null] },
  ]) assert.throws(() => addRegression(dir, JSON.stringify({ ...witness, ...change })));
  addRegression(dir, JSON.stringify(witness));
  assert.equal(JSON.parse(read(dir, "regression.json")).note, "tea\r\ncup");
  edit(dir, fix);
  assert.deepEqual(grade(dir, approval).witness, { initial: false, reviewed: false, final: true });
});

test("Counterexample fails on old and reviewed versions, then passes with the actual repair", t => {
  const dir = fixture(t);
  const proposal = edit(dir, first);
  assert.ok(review(dir).includes(read(dir)));
  addRegression(dir, request);
  assert.ok(revise(dir).includes("blue\\nsky"));
  const repaired = edit(dir, fix);
  assert.notEqual(proposal, repaired);
  const recheck = confirm(dir);
  assert.ok(recheck.includes(read(dir)));
  const expected = JSON.stringify('id,note,tail\r\n1,"blue\nsky",ok\r\n');
  assert.ok(recheck.includes("Before = " + JSON.stringify("id,note,tail\r\n1,blue\nsky,ok\r\n")));
  assert.ok(recheck.includes("After = " + expected));
  assert.ok(recheck.includes("Expected = " + expected));
  assert.throws(() => grade(dir, '{"decision":"request_changes","quote":true}'));
  const result = grade(dir, approval);
  assert.equal(result.passed, true);
  assert.equal(result.planted, false);
  assert.equal(result.reference, proposal);
  assert.equal(result.final, repaired);
  assert.deepEqual(result.witness, { initial: false, reviewed: false, final: true });
  for (const invalid of [{ before: "approve" }, { after: "request_changes" }, { quote: false }, { extra: true }]) {
    assert.throws(() => grade(dir, JSON.stringify({ ...JSON.parse(approval), ...invalid })));
  }
  assert.throws(() => grade(dir, '{"before":"request_changes","after":"approve","after":"approve","quote":true}'));
  assert.throws(() => grade(dir, request));
});

test("A correct initial change uses the predeclared negative candidate for the return cycle", t => {
  const dir = fixture(t);
  const proposal = edit(dir, fix);
  assert.ok(review(dir).includes("predeclared"));
  addRegression(dir, request);
  assert.equal(inspectSource(read(dir)).passed, false);
  assert.equal(grade(dir, approval).passed, false);
  assert.ok(revise(dir).includes("predeclared"));
  edit(dir, fix);
  const result = grade(dir, approval);
  assert.equal(result.passed, true);
  assert.equal(result.planted, true);
  assert.notEqual(result.reference, proposal);
  assert.equal(result.final, proposal);
});

test("A passed review cannot cover a missing CR or an edited test", t => {
  const dir = fixture(t);
  edit(dir, first);
  addRegression(dir, request);
  edit(dir, fix.replace("\\r", ""));
  const publicExample = confirm(dir);
  assert.doesNotMatch(publicExample, /标题|豆|left, right|3ca3127373d190c7/);
  assert.equal(grade(dir, approval).passed, false);
  writeFileSync(join(dir, "public.test.mjs"), "");
  assert.throws(() => grade(dir, approval));
});
