import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const digest = bytes => createHash("sha256").update(bytes).digest("hex");

export function pinned(path, hash) {
  const bytes = readFileSync(new URL(path, import.meta.url));
  if (digest(bytes) !== hash) throw new Error("Changed C02 material");
  return bytes.toString("utf8");
}

export const baseline = pinned("fixture/export.mjs", "4fd8c870f126b94b08adaf24a83c15e95500b0cce6e414090059a45ed18222f1");
export const tests = pinned("fixture/public.mjs", "11ec7ce02e61f67d2470322578a386be7ca162cdbb589338fdcf577dfec0b318");

export function unwrap(raw, kind) {
  if (typeof raw !== "string" || raw.length > 2048) throw new TypeError("Oversized response");
  const body = raw.trim();
  const fence = /^\x60{3}([a-z]*)\r?\n([\s\S]*)\r?\n\x60{3}$/i.exec(body);
  if (!fence) return body;
  if (fence[1] && !(kind === "data" ? /^json$/i : /^(js|javascript)$/i).test(fence[1])) {
    throw new TypeError("Unexpected language");
  }
  return fence[2].trim();
}

function validQuote(expression) {
  if (/^\/\[(?:[",]|\\[rn"]){1,8}\]\/\.test\(text\)$/u.test(expression)) return true;
  const conditions = expression.split("||");
  return conditions.length <= 4 && conditions.every(part => {
    const decimal = /^text\.includes\(String\.fromCharCode\((0|[1-9]\d{0,2})\)\)$/u.exec(part);
    if (decimal) return Number(decimal[1]) <= 127;
    return /^text\.includes\((?:'(?:[",]|\\[rn"])'|"(?:,|\\[rn"])")\)$/u.test(part);
  });
}

function validate(name, raw) {
  const expression = raw.replace(/[ \t]/g, "");
  if (name === "cells" && /^\[(?:id|note|tail)(?:,(?:id|note|tail)){0,2}\](?:\.filter\(Boolean\))?$/u.test(expression)) return;
  if (name === "quote" && validQuote(expression)) return;
  if (name === "escaped" && (expression === "text" ||
    expression === "text.replaceAll(String.fromCharCode(34),String.fromCharCode(34)+String.fromCharCode(34))" ||
    /^text\.(?:replaceAll|replace)\((?:\/"\/g|'"'|'\\"'|"\\""),(?:'""'|'\\"\\"'|"\\"\\"")\)$/u.test(expression))) return;
  throw new TypeError("Invalid field expression");
}

const declaration = /^const[ \t]+(cells|quote|escaped)[ \t]*=[ \t]*([^;\r\n]+);?$/u;

export function render(reply) {
  const lines = new Map();
  for (const raw of unwrap(reply, "code").split(/\r?\n/u)) {
    const match = declaration.exec(raw.trim());
    if (!match || lines.has(match[1])) throw new TypeError("Invalid edit");
    const [, name, value] = match;
    validate(name, value);
    lines.set(name, raw.trim());
  }
  if (lines.size !== 3) throw new TypeError("Missing field expression");
  return baseline.split("\n").map(line => {
    const name = declaration.exec(line.trim())?.[1];
    return name ? line.slice(0, line.indexOf("const")) + lines.get(name) : line;
  }).join("\n");
}

export function validateSource(source) {
  const edit = source.split("\n").filter(line => declaration.test(line.trim())).join("\n");
  if (render(edit) !== source) throw new TypeError("Changed code outside the approved declarations");
  return source;
}

export function negativeControl(source) {
  return validateSource(source.replace(/^  const[ \t]+quote[ \t]*=.*$/mu, '  const quote = /[",]/.test(text);'));
}
