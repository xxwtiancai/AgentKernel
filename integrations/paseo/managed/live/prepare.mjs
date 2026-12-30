import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const directory = process.argv[2];
mkdirSync(directory);
cpSync(new URL("../plugin", import.meta.url), directory, { recursive: true });
mkdirSync(join(directory, "server"));
writeFileSync(join(directory, "server", "installation.ts"),
  'export const installation = "' + randomUUID() + '";\n', { flag: "wx" });
