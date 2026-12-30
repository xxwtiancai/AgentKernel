# Embed a task workbench

Import `mountWorkbench` from `agentkernel-scheduler/workbench`. Serve its browser module and adjacent stylesheet from the same directory. The view mounts in an empty element with a shadow root. The host provides authorized snapshots and a command transport.

```js
import { mountWorkbench } from "agentkernel-scheduler/workbench";

const desk = mountWorkbench(container, {
  workspaces: ["Payments", "Orders"],
  read: workspace => host.snapshot(workspace),
  act: (command, workspace) => host.commit(workspace, command),
});
```

The first workspace opens by default. Omit the list for one workspace. Its stable name is returned as `snapshot.workspace`. Give each workspace a monotonic revision, task list and ordered history. Each task supplies its owner, status, dependencies, allowed actions and optional diff. Filter by status or follow a dependency into its details. Activity lists records for the selected task in the supplied order.

`desk.focus(id)` selects a task. Call `await desk.refresh()` after a reconnect or missed notification. A slow, previous or lower-revision snapshot cannot replace the current workspace. A failed read disables actions. The view refreshes after an unconfirmed command and never resends automatically. `desk.close()` clears this view and ignores late reads. It leaves the host's tasks and any committed writes untouched.

The host rechecks identity, workspace, revision and the exact command at commit time. Bind the command key to its payload before accepting a retry. Keep permissions, credentials and role selection outside the UI. The [reference app](https://github.com/xxwtiancai/AgentKernel/tree/codex/v2-recovery/examples/console) demonstrates two local stores with example actors. It is unsuitable for authenticating a real approver.
