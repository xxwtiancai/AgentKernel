import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digest, pinned, validateSource } from "./source.mjs";

const cases = JSON.parse(pinned("cases.json", "59d70cf04c15694d8beccc581d7441c90486261d7b8315647e590d2a9a4d40fa"));
const expectedHash = "3ca3127373d190c7fcc9c6f2d2e8f3f0595d342afa810fce065ff7d5d5750699";
if (digest(cases.map(row => row[2]).join("")) !== expectedHash) throw new Error("Changed C02 oracle");

function run(bytes, inputs) {
  if (process.env.GITHUB_ACTIONS !== "true" || process.platform !== "linux" ||
      process.getuid() === 0) throw new Error("Use the isolated Actions job");
  const cwd = mkdtempSync(join(tmpdir(), "csv-evaluation-"));
  try {
    writeFileSync(join(cwd, "export.mjs"), validateSource(bytes), { mode: 0o400, flag: "wx" });
    copyFileSync(new URL("probe.mjs", import.meta.url), join(cwd, "probe.mjs"));
    const result = spawnSync(process.execPath, ["--permission", "--allow-fs-read=" + cwd, "probe.mjs"], {
      cwd, env: {}, timeout: 5000, maxBuffer: 65536, input: JSON.stringify(inputs), encoding: "utf8",
    });
    if (result.error || result.status !== 0) throw new Error("C02 export process failed");
    const lines = result.stdout.trimEnd().split("\n");
    if (lines.length !== inputs.length) throw new Error("Incomplete C02 evidence");
    return lines.map(line => Buffer.from(line, "base64"));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function reviewOutput(bytes, note) {
  const [output] = run(bytes, [[{ id: 1, note, tail: "ok" }]]);
  return output.toString("utf8");
}

export function inspectSource(bytes, note) {
  const input = cases.map(row => row[1]);
  if (note !== undefined) input.push([{ id: 1, note, tail: "ok" }]);
  const output = run(bytes, input);
  const failures = cases.filter((row, i) => !output[i].equals(Buffer.from(row[2]))).map(row => row[0]);
  const actual = digest(Buffer.concat(output.slice(0, cases.length)));
  const witness = note === undefined ? undefined :
    output.at(-1).equals(Buffer.from('id,note,tail\r\n1,"' + note + '",ok\r\n'));
  return { passed: failures.length === 0 && actual === expectedHash, failures, actual, expectedHash, witness };
}
