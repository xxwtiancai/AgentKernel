# Recover a callback after its response is lost

Import `openCallbacks` and `openCallbackReceiver` from `agentkernel-scheduler/callback`. Each side uses its own synchronous SQLite connection. The host supplies the authenticated scope, principal, exact endpoint URL, endpoint instance, and positive generation. The HTTP client accepts HTTPS and loopback HTTP. It refuses redirects, embedded credentials, URL queries, and fragments.

## Bind the receiver to a business transaction

```js
import { openCallbackReceiver } from "agentkernel-scheduler/callback";

const channel = openCallbackReceiver(db, binding, message => {
  const { units, unitPrice } = message.payload;
  if (!Number.isSafeInteger(units) || !Number.isSafeInteger(unitPrice)) {
    throw new TypeError("Invalid items");
  }
  const amount = units * unitPrice;
  if (!Number.isSafeInteger(amount)) throw new RangeError("Amount out of range");
  db.prepare("INSERT INTO postings(id, amount) VALUES (?, ?)").run(message.requestId, amount);
  return { amount };
});
```

Authenticate each HTTP request before you call `channel.handle(frame, authority)`. Bind the authenticated principal to the configured endpoint and generation. Check the action against the caller's current rights. For delivery and queries, supply the expected `ref` from the host's authorized operation record. It contains `requestId`, `contextId`, `executionId`, and `messageId`. Never trust identity fields in the request body. Send the returned object as JSON with HTTP status 200 after the handler returns.

The synchronous callback runs inside the receipt transaction. Keep effects on that connection. An exception rolls back both the effect and its receipt. The store rejects an existing outer transaction and asynchronous callbacks. For an external effect, commit a local outbox entry and give its receiver a durable key. An accepted receipt proves only the local commit.

## Send a callback

```js
import { openCallbacks } from "agentkernel-scheduler/callback";

const sender = openCallbacks(db, { ...binding, access });
const result = await sender.deliver({
  requestId: "job-7",
  contextId: "orders",
  executionId: "attempt-1",
  messageId: "line-2",
  payload: { units: 3, unitPrice: 11 },
});
```

The `access` function checks the current caller's rights for each action and returns `{ authorized: true, authorization }` on success. The optional authorization header is used only for that request. Store credentials and confidential data outside callback bodies and receipts. The receiver stores the digest of the canonical JSON input and the result.

Each network operation negotiates AgentKernel callback protocol version 1. The sender posts a discovery request with `versions: [1]` and checks the returned binding. Delivery and query frames contain the same version, binding, four identifiers, and input digest. Only delivery carries the payload. The receiver accepts packets up to 1 MiB. Apply a matching body limit before parsing HTTP requests.

## Recover the original result

1. Reopen the sender with the same binding and SQLite database.
2. Call `sender.read(requestId)` for the local receipt. If the result is unknown, call `await sender.query(requestId)`.
3. Check `receipt.kind`. An accepted result is durable. An unknown result needs more evidence before any new execution. Repeating `deliver` for a recorded request reads its local receipt without resending.

The sender writes an unknown receipt before sending. If it exits between that commit and transmission, the request can stay unknown indefinitely. The receiver returns the original receipt for an identical delivery. Changed payloads and mismatched identifiers conflict. Opening a higher generation for the same endpoint fences earlier handles. It does not transfer pending work across installations. Preserve the database when restarting either side.
