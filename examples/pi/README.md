# Pi · review a patch with one execution slot

`/ak-review change.diff` gives a quick triage report inside a trusted Pi project.
One worker counts changed text files and test paths. A second checks added lines
for merge markers and focused tests such as `it.only(...)`. The lead returns
`join` to release its single slot, then resumes with both answers. Each command
uses its own team and one in-memory snapshot of the patch.

## Add to an existing project

1. Use [Pi 1.12.0](https://pi.dev/changelog) on Linux with Node 24. Install the
   AgentKernel package archive in your project with `npm install ./agentkernel-scheduler-0.1.0-dev.1.tgz`
   (substitute the actual filename from `npm pack` in the AgentKernel checkout).
2. Copy only [ak-review.ts](ak-review.ts) to `.pi/extensions/ak-review.ts`.
   Review the extension before trusting it. [Pi extensions](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/coding-agent/docs/extensions.md#L123-L170)
   run with the user's permissions. Open the trusted project in Pi or run `/reload`.
3. Save a small Git diff at the project root as `change.diff`. In Pi, run
   `/ak-review change.diff`. A patch with one source file and one focused test
   might show the following.

```text
change.diff — text files 2, test paths 1
tests/auth.test.ts:9 focused test
```

The command reads one regular UTF-8 `.diff` or `.patch` file up to 256 KiB.
Use a plain filename without directories or spaces. It inspects Git text
hunks with simple unquoted `+++ b/...` paths. Deleted files, binaries,
rename-only changes and unsupported paths are skipped. It counts test
paths by directory or filename convention. This cannot establish coverage.
The report includes up to five matching locations and never includes line
contents. Paths in the patch are labels only.

The workers are ordinary functions. The command never runs Git, project
scripts or a model. It uses no Pi Messenger state or background service.
Remove the extension file and reload Pi to unregister the command.

## Isolated integration check

In a disposable Linux Node 24 project, copy this directory to `examples/pi`
and set `AGENTKERNEL_TGZ` to the package archive.

```sh
npm install --ignore-scripts --no-save --no-audit --no-fund "$AGENTKERNEL_TGZ" @earendil-works/pi-coding-agent@1.12.0
node --test examples/pi/extension.test.mjs
```

The test uses Pi's public [extension loader](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/coding-agent/src/core/extensions/loader.ts#L888-L936)
to discover the TypeScript file and calls the registered handler. It supplies
the working directory, trust decision and notification sink. Pi's trust dialog,
terminal UI and model sessions are outside this check. No credentials are needed.
