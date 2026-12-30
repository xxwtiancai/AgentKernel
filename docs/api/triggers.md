# Durable triggers

`openTriggers(db, scope, options?)` uses the same synchronous SQLite connection as [workflow checkpoints](flows.md). The host owns the connection, its clock and the wake-up mechanism. This entry starts no background process.

## Register and consume an event

```js
import { openFlows, openTriggers } from "agentkernel-scheduler/sqlite";

const flows = openFlows(db, "editorial");
const triggers = openTriggers(db, "editorial");
triggers.define({
  id: "review-pr", version: "v1", kind: "pull_request", source: "repository-7",
});
triggers.deliver("review-pr", {
  id: "delivery-42", source: "repository-7", kind: "pull_request", payload: { commit: "head-7" },
});

const accepted = triggers.claim("review-pr", occurrence => {
  flows.start({
    id: occurrence.key, workflow: "review", version: occurrence.version, input: occurrence.input.payload,
  });
  return true;
});
```

Register the `review` workflow definition first. Authenticate the source and validate the payload before calling `deliver`. The source string identifies a trusted route. A request body cannot establish the caller's identity. Keep private content in host storage and pass a reference as the payload.

The scope, trigger ID, and immutable definition identify a registration. Repeating a registration returns its current status. Changing that definition under the same ID fails. A delivery ID is unique within this registration. Reusing it with identical input returns `duplicate`, even after consumption. Changed content fails. Distinct registrations can independently consume the same upstream event.

`claim(id, record)` consumes at most one eligible occurrence. It returns the occurrence after the synchronous callback returns true. Write the checkpoint or dispatch intent through the same database in that callback. A false return rolls back both writes. An exception rolls them back and propagates. An enclosing transaction can still roll back the claim. Send external effects only after the outermost commit. Use the occurrence key for downstream deduplication. A claim alone provides no proof of remote completion.

## Sources and sessions

- `manual`, `webhook`, `issue`, `pull_request`, `comment`, and `chat` target a new session. An optional `quietMs` keeps the latest distinct payload within the quiet period. Repeated delivery IDs never extend the deadline. Already eligible payloads remain queued.
- `signal` targets a specific `wait` key. Derive it from the run, version, step path, visit and item. Register before accepting events. Signals can arrive before the workflow begins waiting. Decline the claim until the matching wait exists. A signal cannot confer human approval.
- `once` uses an absolute `atMs`. The next due time becomes null on commit.
- `interval` and `heartbeat` start at `firstAtMs` and repeat every `everyMs`. A heartbeat requires both the original session and its instance. Recheck both before recording a resume. Other scheduled triggers request a new session.
- `calendar` starts at or after `fromMs`. Supply an IANA `timeZone`, a 24-hour `hour` and a `minute`. Omit `weekdays` for every day or supply distinct ISO weekday numbers, Monday 1 through Sunday 7. A nonexistent wall time has no occurrence. A repeated minute fires at its first instant only. Keep the host's time-zone data consistent across workers.

## Missed occurrences and control

Every recurring trigger declares `missed`. Use `all` to claim overdue slots in order, one per transaction. Use `latest` to claim only the newest due slot. Use `skip` and a nonnegative `graceMs` to discard that newest slot too when its lateness exceeds the grace period. The next deadline follows the original cadence. The sequence includes skipped occurrences. A skipped slot advances the schedule without recording a new run.

`read(id)` returns the definition, mode, configuration revision, sequence, skipped count, next scheduled time and pending input count. Call `setMode(id, revision, mode)` with the observed revision. Pausing suspends new claims while inputs queue. Reactivating applies the missed occurrence policy. Disabling is terminal for that registration. It retires pending inputs and prevents future starts. It leaves earlier committed work intact.

## Time and recovery

The default clock reads SQLite UTC milliseconds inside the transaction. A host can provide `options.now` as a synchronous authority-clock reader. The clock never comes from an event payload. After a rollback of wall time, claims wait for the last committed time. Concurrent claimants use [the shared write transaction](sqlite.md).

`watermark()` returns the scope's committed revision. A host that restores backups can supply `options.minimumWatermark` to read a separately persisted lower bound. A stale restore throws with code `stale`. The host must fence previous writers and keep the lower bound current. A database copy cannot establish its own freshness.

The session distinction follows [Paseo's scheduled runs and heartbeats](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/schedule/service.ts#L1081-L1175). This entry implements the daily and weekly subset using built-in time-zone formatting. Full cron parsing and host-specific authorization stay with the host.

Once an authority registers `minimumWatermark` on a scope, that scope records the requirement in SQLite. A subsequent unguarded open or an older unguarded handle fails with `stale`. Backups created before this opt-in require separate host fencing.
