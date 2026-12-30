# Deliver queued mail on one filesystem

Use `scanMaildir` from `agentkernel-scheduler/maildir` on Linux with Node 24. The host owns the mailbox root and authorizes each sender and recipient. Give every project and installation a distinct private root. Use one scanner per route. The scanner needs no database or background service.

## Set up a route

1. Create a private root with mode `0700`. Keep the queue, quarantine and inbox on one local filesystem that supports hard links. The host must own the directories. Keep paths free of symlinks and external writers.
2. Create `queue/billing/review` and `quarantine/billing/review` under the root. The receiver creates `inbox/review/billing` when ready. Use the reverse route for replies.
3. Write each complete UTF-8 JSON record to a new file with mode `0600`. Give the file a unique UTF-8 name ending in `.json` only after writing it. The scanner sorts names by byte value. Prefix names with fixed-width sequence numbers to control scan order. Reserve `.<id>.delivery` in the queue for the scanner.
4. Scan on startup and whenever the host detects new mail or a receiver reconnects.

```js
import { scanMaildir } from "agentkernel-scheduler/maildir";

const counts = scanMaildir("/srv/billing/mail", "billing", "review", message => {
	console.log("Appended", message.id);
});
console.log(counts.pending);
```

## Write and consume messages

This request sends a calculation to the reviewer.

```json
{"version":1,"id":"order","from":"billing","to":"review","body":"7 x 125"}
```

The receiver reads `inbox/review/billing/order.json`. A reply identifies the original request on the reverse route.

```json
{"version":1,"id":"receipt","from":"review","to":"billing","body":"875","replyTo":"order"}
```

Use 1 to 64 ASCII letters, digits, underscores or hyphens for parties, IDs and reply IDs. Each record is at most 1 MiB. Use the literal integer token `1` for `version`. The scanner rejects decimal and exponent forms before duplicate detection. The legacy format omits `version` and uses `text` in place of `body`. The accepted record contains `id`, `from`, `to`, `body` and an optional `replyTo`. Keep this record immutable for the replay window.

## Interpret the counts

- `appended` counts records first published to the inbox. Track read acknowledgements and business results separately.
- `duplicate` counts exact retries of the normalized record. The inbox file remains unchanged.
- `quarantined` counts damaged, oversized, misaddressed and conflicting records. Inspect their original bytes in the quarantine directory. A malformed UTF-8 filename also goes to quarantine with its original name bytes. A filename collision keeps both copies.
- `pending` counts valid files whose receiver directory was absent. Rescan the same route once the receiver returns.

The optional synchronous observer runs after the inbox file is published and before the queue entry is removed. A crash can prevent the observer from finishing. On restart the inbox remains authoritative. The scanner removes a matching retry without notifying the observer twice. Store durable downstream work independently of this notification.

An unsafe path or an unexpected filesystem error stops the scan. Check the host's directory ownership and preserve unprocessed entries. This protocol covers process interruption on a trusted local filesystem. Power loss, competing scanners, and shared network filesystems require separate guarantees.
