# Collect a delegated review on Paseo

The G2a entry connects a restricted, authenticated Paseo device to the
application-owned AgentKernel store. The [host check](../tool/README.md)
uses Paseo 45e16b0b and the installed Node 24 scheduler archive.
The plugin directory by itself cannot establish who issued a model call.

## Assemble and install

The [Actions workflow](../../../../.github/workflows/paseo-tool.yml) installs
the verified scheduler in an empty consumer. [package.sh](package.sh)
assembles the directory plugin from that installation, the entry module,
the receipt bridge and the report adapter. The workflow records a SHA-256
digest, extracts the private archive and supplies the extracted directory
to the daemon. The server module imports resolve inside this directory.
No npm registry publication or additional service is required.

Install the host changes from the same source revision in a disposable
copy of the pinned daemon. The [input patch](../codex-input/forward.patch)
preserves the client ID, the [queue patch](../receipts/groups.patch) keeps
managed items separate and [attach.mjs](../tool/attach.mjs) checks the
sender before native deduplication and links the isolated provider call.
The latter file also contains test-only process observation and crash
points. It is scoped to a designated test agent. It must be separated
from deployment instrumentation before a production rollout.

The administrator enables plugins, installs the directory and
[activates](../live/prepare.mjs) a new installation. The scope identifies
the server and the installation together. Reload preserves it. Removing
the plugin and installing it again creates a new scope. The plugin never
writes the daemon database.

## Operate a review

1. The application uses `openChannel(dataDir, scope)` from
   [channel.mjs](channel.mjs) with its own SQLite storage and the
   scope obtained by the administrator via `review.scope`. Register the
   two business tasks and tick the shared scheduler. For each start,
   call `prepare(actionId, account, bytes)`. Save the immutable artifact
   under its returned message ID in the private data directory before
   allowing dispatch.
2. The authenticated sender calls `review.control` with `op: "dispatch"`
   and the action ID. The plugin reads the instruction and target from
   the pending action. Native Paseo owns queue delivery. Only its final
   admission callback can claim the grant. After restart, admission must
   use the active installation, current sender permissions, original
   account, target, instruction and artifact.
3. The trusted host observes the actual Codex input and tool request.
   Its `receive` transaction records the verified payload and callback
   before acknowledging the tool. Never pass a model's claimed identity
   to this method. Unsupported, missing or ambiguous evidence cannot
   settle the task.
4. The device uses `review.control` to answer a question by ID, stop a
   task by epoch, or transfer its ownership. Only the application can
   preauthorize a specific successor through `allowHandoff`. The RPC
   cannot nominate a different successor. The current owner collects
   the result using `op: "collect"` and the message ID. Each new call
   checks the device's live permissions. The grant remains held until
   execution finishes.
5. Read `review.next` on the recipient device. Store the notification
   durably using its ID to deduplicate before replying via `review.ack`.
   A repeated read can return the same unacknowledged item. Confirmation
   removes it from delivery. The device keeps its own receipt across
   reconnects.

The [contract tests](channel.test.mjs) use actual SQLite and synthetic
provider facts. The host experiment uses automated devices, a single
isolated Codex worker and an explicit application policy. The experiment
cannot establish a human decision, cross-platform handoff, or full
scheduler takeover. For the G2a rollback, suspend new managed requests,
resolve outstanding items in their original installation and restore
the original host copy. Preserve the application database for audit.
