# Bound the in-process callback queue

Use one scheduler for all tenants sharing a resource. Pass the tenant as the session key when the policy is per tenant.

```js
import { Scheduler } from "agentkernel-scheduler";

const workers = new Scheduler(4, {
  perSession: 1,
  maxWaiting: 100,
  maxWaitingPerSession: 20,
  waitTimeoutMs: 2000,
});
const result = await workers.run(tenantId, () => render(document));
```

The first argument measures global capacity in weight units. The optional `perSession` value caps simultaneously running callbacks for a key. Capacity and the session cap must be positive integers. Session order is FIFO. A session at its execution cap yields the turn to other eligible sessions. The next eligible heavy callback keeps its reservation when waiting for more global capacity.

The two waiting limits count callbacks that cannot start now. Use zero to allow immediate admission only. A full waiting list can still admit an unrelated session that fits immediately. Excess requests reject with `queue_full`. A waiting timer accepts integer milliseconds from 1 through 2,147,483,647. It rejects with `queue_timeout` before execution. A grant cancels the waiting timer. The running operation retains its slot until it settles, even if its caller aborts.

Omitting the options preserves the original unbounded queue behavior. Waiting state belongs to this process. Use a [durable store](sqlite.md) for workflows that must resume after a restart.
