# Isolated Git candidates

Use `openWorkspaces` from `agentkernel-scheduler/workspace` in a trusted Node host. This driver requires Node 24 with built-in SQLite, a POSIX filesystem and Git with [merge-tree](https://git-scm.com/docs/git-merge-tree) support for writing trees. The consumer tests use local repositories created on isolated Actions workers.

Pass a local Git working tree and an existing private directory outside it. Use an empty root owned by the host user with mode `0700`. Keep it on storage suitable for SQLite. The host controls writes to this root and its repository metadata. Give each author a different request ID. Authorization, worker isolation and evidence of process exit belong to the host.

```js
import { openWorkspaces } from "agentkernel-scheduler/workspace";

const spaces = openWorkspaces({ repository, root });
const job = spaces.prepare(owner, { id: requestId, base: commitId });
const change = spaces.capture(owner, job);
const preview = spaces.preview(owner, job, "refs/heads/integration");
```

Use a full commit ID for `base`. Run the author in `job.directory` and commit the candidate there before calling `capture`. Each [worktree](https://git-scm.com/docs/git-worktree) has its own files, detached HEAD and index. Two authors can change the same path independently. They share the Git repository. This is suitable for trusted callbacks. Use a host sandbox for untrusted code. The driver disables Git hooks and network protocols for its own commands. It assumes trusted repository configuration and a trusted Git executable.

## Preparation and recovery

The host can supply a synchronous initializer as the third argument of `prepare`. Key its effects by `job.instance`. After an exception or an interrupted initializer, reopen the same root and repeat the request with the initializer. It runs again on the same instance. An already completed initialization returns its original lease. Keep setup short and perform external side effects separately. A partial Git checkout that cannot prove the original identity or clean base stays preserved for inspection.

Keep the owner ID outside worker-controlled messages. Pass the exact lease again after reopening the manager. A mismatched owner, instance, root or replaced checkout cannot inherit an earlier lease. The driver refuses a worktree that has switched to a named branch.

## Review and apply

`capture` returns the base, instance, candidate revision, patch bytes and SHA-256 of the patch. The host stores and authorizes those bytes according to its artifact policy. A dirty tree blocks review. The binary diff and Git output are bounded at 16 MiB per command.

`preview` computes a merge tree with no branch update. Use an existing, dedicated, unoccupied local branch under `refs/heads/`. The selected checkout, the destination head, the merge tree and the patch checksum contribute to the review version. A conflicting preview reports the affected paths and keeps both worktrees. Have the author fix the conflict in its own checkout, commit and request a new review.

On explicit approval the host calls `spaces.apply(job, preview, approval)`. Supply the approved facts from the trusted decision record. The host must verify the actor's permission and the scope of the decision on every call.

```js
const approval = {
  id: decisionId, actor: reviewer, owner, allowed: true, operation: "apply",
  target: preview.target, version: preview.version, expiresAtMs,
};
const receipt = spaces.apply(job, preview, approval);
```

Only a ready preview can be applied. The driver checks the current candidate and destination again, then records a merge commit with the destination and selected candidate as parents. A [conditional ref transaction](https://git-scm.com/docs/git-update-ref) records the destination and decision receipt together. Repeating the same approved command returns the same receipt. Other candidates and the original checkout are unchanged. The driver never pushes upstream. The host must prevent concurrent checkout of the integration branch and changes to the selected checkout during publication.

The driver checks expiry when accepting the grant, after acquiring the writer, and immediately before issuing the atomic Git reference update. If a response was lost, call `spaces.published(job, preview, approval)` with the exact original values. After verifying the caller's current permission to inspect receipts, this read can use an expired grant. It returns the original publication or `undefined` when no matching receipt exists. It never changes a ref. A historical receipt may belong to a revision that has since been rolled back. An absent receipt does not prove that a separate writer has stopped.

Rollback needs a new decision with `operation: "rollback"`, `version: receipt.version`, a new decision ID, and the same target and owner. Call `spaces.rollback(receipt, approval)`. If the branch still points to the published revision, rollback appends a commit restoring the previous tree. A newer branch head blocks rollback. Use `spaces.rolledBack(receipt, approval)` to query an earlier rollback with its exact original decision, including after expiry. The receipt must match the previous publication, parent commit and restored tree.

## Cancellation and release

After confirming that the original worker and all authorized writers have stopped, call `spaces.release(owner, job, { instance: job.instance, stopped: true })`. An active worker or modified, ignored or untracked files produce a preserved result. Replaced paths are refused. A clean checkout is archived under a private local ref before normal Git worktree removal. Repeating release returns the original archive receipt. Start a fresh request using the receipt's revision to restore the contents in a new instance. The host controls archive retention.

Call `spaces.close()` after the last operation. Keep the root and SQLite file with the repository. Restoration from unrelated backups, cross-host checkout coordination, speculative writes outside the checkout and independent access to the same path by unmanaged processes are outside this driver's guarantees.
