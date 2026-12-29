# AgentKernel Scheduler

A small, dependency-free scheduler for async tool calls. Share one scheduler
inside your agent host. Give each session a stable key. Submit functions
before they start work so another session gets a turn.

```python
from agentkernel_scheduler import Scheduler

queue = Scheduler(limit=2)

async def execute(session, sandbox, argv):
    return await queue.run(session, sandbox.commands.run, argv)
```

```javascript
import { Scheduler } from "agentkernel-scheduler";

const queue = new Scheduler(2);
const execute = (session, sandbox, argv) =>
  queue.run(session, () => sandbox.commands.run(argv));
```

No CLI, shell edits, account or server required for local callbacks.
OpenSandbox is optional. The caller retains ownership of the sandbox.
See the [examples](https://github.com/xxwtiancai/AgentKernel/tree/main/examples).
