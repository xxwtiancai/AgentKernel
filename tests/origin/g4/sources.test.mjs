import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

function pin(file, digest, start, end) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const content = start === undefined ? source : source.split("\n").slice(start - 1, end).join("\n");
  assert.equal(createHash("sha256").update(content).digest("hex"), digest, file);
}

test("Frozen workload, common Orca task store and T3 pressure reference", () => {
  pin("./cases.mjs", "94cb390c41c48fad5678e5107fb34dc1daa1f34f1f7dd0fcbd94cb6b05564032");
  pin("../orca.mjs", "1c36b1dcd957f1f4394982576fab048648b834fa1dd2b2bca02a735ba860af8c");
  pin("../t3-pressure.mjs", "516129f618ac640afbf5d942887d5e15e920f4a3dc540c99d10374018e71020d");
});

test("The local start check and its retry predicates match Orca 8a238481", () => {
  pin("../ORCA-LICENSE.txt", "ff1b611f80580d49f4b97e93a97b24eb050b0671b26b8afe16341fab699112f3");
  pin("./orca.mts", "93952b894ed0345c20a7d586d7eb15992a95fa4c24f65e55429c9a5f723bfaa1", 31, 41);
  pin("./orca.mts", "134b5a74cd08b259ee3e4f6f75a7777253890641431dba0521e7cdab83fe5438", 43, 160);
  pin("./orca.mts", "715cd6ccea1dd64a516069fc1a57b7daefeecef336155342abb064bcb15a263b", 43, 258);
});

test("Model windows, selection and the pure multi-pool calculation match T3 d162d2b4", () => {
  pin("./T3-LICENSE.txt", "935d8f2af0c703f9c39517ee57cc4930b19d02d533be930b63f0e82f93614b43");
  pin("./t3.mts", "e9844ca488876575548a5cdf4dfa230a37952577f21458c20951ea420eca001c", 16, 30);
  pin("./t3.mts", "1052c4990c6e0f5e3741d5d086e7a7990a44d4c72ee7ed7fb739c0a925d8f814", 32, 45);
  pin("./t3.mts", "afb83fe59a7780be754c9ab03b36451ccaef207dd36a4fb2a939cdd3571b794f", 47, 67);
  pin("./t3.mts", "a47c41e7fd83cffff743f657f460407e237a909e2fd8740d0a9bf999f11aa433", 74, 132);
});
