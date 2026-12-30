# Receive GitHub issues and pull requests

`openGitHubInbox` imports a complete REST observation into the [SQLite board](board.md). It shares the board transaction, workflow definitions, revision checks and optional writer watermark. It never connects to GitHub, posts a comment or merges a pull request.

## Supply an authenticated observation

Use a read-only host integration to fetch the repository, [issue](https://docs.github.com/en/rest/issues/issues#get-an-issue) and every page of its [issue comments](https://docs.github.com/en/rest/issues/comments#list-issue-comments). For a pull request, also supply the [pull resource](https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request) with the exact base repository and head SHA. Use the public github.com REST resource URLs. Reject incomplete pagination and repeat the fetch if the issue changes during collection. A webhook can schedule that fetch. Never pass an unverified webhook body as an authenticated observation.

```js
import { openBoard, openGitHubInbox } from "agentkernel-scheduler/sqlite";

const inbox = openGitHubInbox(db, scope, {
  repositoryId: installation.repositoryId, workflow: "triage", version: "2",
  current: () => accessFor(installation),
});
const board = openBoard(db, scope, inbox.source);
const status = inbox.receive({ repository, issue, comments, pull });
const card = board.read(String(issue.number), reader);
```

Omit `pull` for a regular issue. Use the numeric repository ID from the trusted installation. Give the host bridge the board source `github:<repositoryId>` and the `read`, `manage` and `receive` permissions. Keep writeback credentials separate. Never convert a comment author into the executing identity. All titles and bodies are untrusted data.

## Dispatch policy

By default a new card requires a separate approval. Set `approval: false` only under explicit host policy. The inbox receives no authority to approve, pass a check or claim a run. Before any claim, define the named workflow and version through [openFlows](flows.md). The board supplies the canonical issue description and each comment as JSON text in the workflow's comment input. An edit retains its author and original ID.

The repository, item, selected policy and last observation persist together. Duplicate snapshots do nothing. Older ones return `stale`. Conflicting observations with the same timestamp, missing authors or previously recorded comments that disappear require reconciliation. An independent local title, head or closure change blocks a new conflicting import. Verify the remote state again before any external effect. The adapter expects the full observation, including an authoritative open or closed state, and cannot infer removal from an incomplete list. This path excludes inline review threads, enterprise API origins and outbound GitHub writes.
