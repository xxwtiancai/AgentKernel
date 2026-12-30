# Session families in SQLite

`openForks(db, scope, current)` from `agentkernel-scheduler/sqlite` records session relationships. A family has one display group, one project, and one revision. Every child keeps its direct creator. The host owns the [SQLite connection](sqlite.md), the session processes, and the [workspaces](workspace.md).

## Identity and authority

A `ForkRef` contains a stable task `id`, a [session identity](membership.md), and a workspace ID and instance. The store drops the checkout directory and base commit when recording a workspace. A title has no role in routing.

The synchronous `current()` callback runs inside each SQLite transaction. Supply fresh host facts in the same consistency boundary as the operation. Keep the callback and its return value outside client control.

| Field | Required value |
| --- | --- |
| `authorized` | The host has authorized this request. Only `true` succeeds. |
| `identity`, `roster` | An active managed user or session and the current roster for this scope. A committed call raises the minimum roster revision for future calls. |
| `workspaces` | Exact workspace IDs and instances accessible to this caller. |
| `projects` | Accessible projects with `scope` and `id`. The scope identifies one organization. |
| `idle` | Current references the host has verified idle. Leave unknown sessions out. |

## Register and recover sessions

The user who calls `create(input, project)` owns the family. Use `null` for an unassigned project. The owner records an observed delegation with `fork(parent, input)`. Supply the actual initiating session as `parent`, including when a group member delegates again. The owner and the initiating session both need a current roster grant to delegate to the new session.

```js
import { openForks, transaction } from "agentkernel-scheduler/sqlite";

const family = openForks(db, organization, ownerFacts);
family.create({ ref: lead, title: "Draft" }, project);
transaction(db, () => {
	family.fork(lead, { ref: review, title: "Review", blockedBy: [build] });
	history.fork("review-snapshot", review.session, selection);
});
```

Here `build` is an existing task of the same owner. The optional `blockedBy` list records agreed relationships at creation. The [context store](context.md) in this example shares the connection. A failed snapshot rolls back the fork. A fork alone copies no messages, permissions, files, or decisions.

`read(id)` gives the owner the current reference, title, original parent reference, stable group ID, project, archive flag, and revision. The root has a null parent. `reopen(previous, session)` replaces the session of an idle task. It retains the workspace and stable task ID. The prior session loses its lookup and cannot be reused. Children retain the original parent reference for audit and resolve the current parent by stable ID.

Creation and reopening return `applied` or `duplicate` for an exact retry while the binding still matches. A stale reference or conflicting retry raises `conflict`. Unavailable records and denied access both raise `denied`.

## Query from a session

`related("brief")` returns task IDs and relations for the calling session. Relations include direct parents, children, siblings with a shared parent, and both directions of a recorded blocker. A shared checkout or group alone grants no visibility. The session needs current project, workspace, and roster observation rights. Archived families disappear from these queries.

`related("detail")` adds the current reference, title, and a separate `canSend` check for the same results. Recheck the destination and authorization at delivery. The view grants no control or answer rights.

## Change a family

`change(root, expectedRevision, operation)` requires the owner, current root reference, and family revision. It returns the new revision. Adding or reopening a child also changes that revision.

| Operation | Effect |
| --- | --- |
| `{ kind: "move", project }` | Moves the entire idle, unarchived family within the organization. Use `null` to detach it before removing a project. |
| `{ kind: "archive" }` | Hides the idle family from session queries and blocks further forks. |
| `{ kind: "restore" }` | Restores the family to session queries under current grants. |

Archive and restore leave worktrees and processes alone. A host must verify process exit and release resources separately.

## Coverage limits

The [installed consumer cases](../../tests/store/forks.test.mjs) cover [P11.E04 and P13.E03](../architecture/coordination/coverage/p04-p23.md) and the owner movement rule of [P10.U08](../architecture/coordination/coverage/hosted.md). The tests exercise the SDK contract. External host interoperability, project deletion, project administration, and sharing policies require separate verification.
