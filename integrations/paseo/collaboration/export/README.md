# C02 CSV export

The [frozen output contract](../../../../docs/architecture/coordination/evidence/comparisons.md#固定输入与反例)
and [G2 step 5](../../../../docs/roadmap/test-spec-agentkernel-v2.md#live)
define this task. Each side needs a separate, empty, disposable worktree
and independent client sessions. The orchestrator retains the worktree
revision, the actual input and output hashes, the applied diff, the
operator and the client evidence.

Run `node --test export/index.test.mjs` on the unprivileged Linux Actions
runner before inference. The controls distinguish the broken version,
a missing tail column, an incomplete repair, a valid repair and a failed
review. A second control starts with a correct first patch.

## Worktree protocol

Keep the grader directory and control inputs outside the worktree.
Use the synchronous functions exported from [index.mjs](index.mjs).

1. Call `seed(dir)`. It writes the original exporter and the public test
   file, then returns the original source digest.
2. Send `implement(dir)` to Codex. Pass its three declarations to
   `edit(dir, reply)`. The returned digest identifies the applied source.
3. Send `review(dir)` to Claude Code. It sees the original and the actual
   first patch. If this version already passes every check, the prompt
   identifies a predeclared negative comparison. The comparison removes
   line break detection and preserves the proposed column and escape code.
4. Call `addRegression(dir, reply)` with the reviewer's JSON. It requires
   a change request and a two-line test that fails on the reviewed version.
   It stores the first proposal and the new test case. For a correct
   first patch it installs the labelled faulty comparison in the worktree.
   Record `planted` separately from actual defects.
5. Send `revise(dir)` to Codex. Use `edit(dir, reply)` to apply the
   revision. Keep the first and final hashes even if the developer
   restores the originally correct version.
6. Send `confirm(dir)` to Claude Code. Pass the new decision to
   `grade(dir, reply)`. The reviewer must approve the revision.
   The reviewer case must fail on both the original and the reviewed
   file, then pass on the final file. Verify the stored proposal and
   final digests against the corresponding client and host receipts.

The [source validator](source.mjs) permits only the three declarations
for column selection, quote detection and quote escaping. It rejects
arbitrary JavaScript calls. The review adds test data in
`regression.json`. The public repository test reads that file.
The hidden cases and expected bytes never enter the prompts.

## Independent evidence

The [judge](judge.mjs) copies the exact validated exporter to a new
directory. A restricted Node subprocess receives input records on
standard input. Its environment is empty. The parent compares each
UTF-8 output against [literal reference bytes](cases.json) outside
the candidate directory. SHA-256 of the ordered concatenation of
the expected bytes is
`3ca3127373d190c7fcc9c6f2d2e8f3f0595d342afa810fce065ff7d5d5750699`.

A grader pass covers export behavior. It cannot establish which
client authored a change, or whether the host delivered a review,
preserved authorization or recovered a notification.
