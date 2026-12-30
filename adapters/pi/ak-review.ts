import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createTeam } from "agentkernel-scheduler/coordination";

// Accept a single regular file in the workspace root. Never invoke a shell or Git.
async function snapshot(cwd: string, name: string) {
  const file = await open(join(cwd, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw new Error("Expected a regular file");
    const limit = 256 * 1024;
    const bytes = Buffer.alloc(limit + 1);
    let used = 0;
    while (used <= limit) {
      const { bytesRead } = await file.read(bytes, used, bytes.length - used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used > limit) throw new Error("Patch too large");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, used));
  } finally {
    await file.close();
  }
}

// Read the post-image paths and text hunks only. Never open a path named by the diff.
function changes(patch: string) {
  return patch.replaceAll("\r\n", "\n").split(/^diff --git /m).slice(1).flatMap(block => {
    const start = block.indexOf("\n@@ ");
    if (start === -1) return [];
    const path = /^\+\+\+ b\/([\w./@+-]+)$/m.exec(block.slice(0, start))?.[1];
    return path ? [{ path, hunk: block.slice(start + 1) }] : [];
  });
}

type Files = ReturnType<typeof changes>;

function scope(files: Files) {
  const tests = files.filter(({ path }) => /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[^/]+$/.test(path));
  const summary = tests.length ? `test paths ${tests.length}` : "no test paths in these hunks";
  return `text files ${files.length}, ${summary}`;
}

function risks(files: Files) {
  const flags: string[] = [];
  for (const { path, hunk } of files) {
    let line = 0;
    for (const row of hunk.split("\n")) {
      const header = /^@@ -[\d,]+ \+(\d+)(?:,\d+)? @@/.exec(row);
      if (header) line = Number(header[1]);
      if (!line || (row[0] !== "+" && row[0] !== " ")) continue;
      if (/^\+\s*(<<<<<<<|>>>>>>>)/.test(row)) flags.push(`${path}:${line} conflict marker`);
      if (/^\+.*\b(it|test|describe)\.only\s*\(/.test(row)) flags.push(`${path}:${line} focused test`);
      line++;
    }
  }
  if (!flags.length) return "No added conflict markers or focused tests found.";
  return flags.slice(0, 5).join("\n") + (flags.length > 5 ? `\n…and ${flags.length - 5} more` : "");
}

export default function register(pi: ExtensionAPI) {
  pi.registerCommand("ak-review", {
    description: "Check one Git patch for test paths, focused tests and conflict markers",
    async handler(args, ctx) {
      if (!ctx.isProjectTrusted()) return ctx.ui.notify("Review requires a trusted project.", "warning");
      const name = args.trim();
      if (!/^[\w-][\w.-]*\.(diff|patch)$/.test(name)) {
        return ctx.ui.notify("Use /ak-review change.diff with a file in the project root.", "error");
      }
      let files: Files;
      try {
        files = changes(await snapshot(ctx.cwd, name));
      } catch {
        return ctx.ui.notify("Cannot read a regular UTF-8 patch up to 256 KiB.", "error");
      }
      if (!files.length) return ctx.ui.notify("No supported Git text hunks found.", "warning");

      // A single slot is enough. The lead parks until both checks finish.
      const team = createTeam({
        concurrency: 1,
        agents: {
          lead: ({ input, answers }) => answers.scope === undefined
            ? { kind: "join", children: { scope: { to: "scope", input }, risks: { to: "risks", input } } }
            : { kind: "done", text: `${input} — ${answers.scope}\n${answers.risks}` },
          scope: () => ({ kind: "done", text: scope(files) }),
          risks: () => ({ kind: "done", text: risks(files) }),
        },
      });
      const review = await team.delegate({ to: "lead", input: name });
      ctx.ui.notify(await review.result(), "info");
    },
  });
}
