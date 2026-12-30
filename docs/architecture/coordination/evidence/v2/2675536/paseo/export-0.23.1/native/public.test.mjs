import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { exportRows } from "./export.mjs";

test("ordinary records retain all three fields", () => {
  assert.equal(exportRows([{ id: 4, note: "tea", tail: "end" }]), "id,note,tail\r\n4,tea,end\r\n");
});

test("zero and empty final columns survive quote escaping", () => {
  assert.equal(exportRows([{ id: 0, note: 'a"b', tail: null }]), 'id,note,tail\r\n0,"a""b",\r\n');
});

const regression = new URL("regression.json", import.meta.url);
if (existsSync(regression)) {
  test("the reviewer example remains one record", () => {
    const { note, quote } = JSON.parse(readFileSync(regression, "utf8"));
    const expected = quote ? '"' + note + '"' : note;
    assert.equal(exportRows([{ id: 1, note, tail: "ok" }]), "id,note,tail\r\n1," + expected + ",ok\r\n");
  });
}
