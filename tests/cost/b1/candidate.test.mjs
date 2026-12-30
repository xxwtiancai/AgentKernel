import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verify, verifyProcesses } from "./contract.mjs";
import { open } from "./candidate/index.mjs";

const dir = process.env.B1_OUT ?? mkdtempSync(join(tmpdir(), "b1-project-"));
mkdirSync(dir, { recursive: true });

test("B runs the same small project workload through the installed runtime", () => verify(open, dir));
test("B restores each interrupted project and arbitrates the last slot across processes", () =>
  verifyProcesses(new URL("./candidate/index.mjs", import.meta.url), dir));
