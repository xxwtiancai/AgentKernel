# OpenSandbox + AgentKernel

[中文](#中文) · [Python](python_demo.py) · [Node.js](node_demo.mjs) · [Command test](https://github.com/xxwtiancai/AgentKernel/actions/workflows/embed.yml)

**Already have a sandbox?** Share one scheduler across sessions. Call it at the point where your application would start a foreground command. The scheduler returns the SDK's original execution object, including its exit code and logs.

```python
from agentkernel_scheduler import Scheduler

tools = Scheduler(limit=2)

async def run(session, sandbox, argv):
    return await tools.run(session, sandbox.commands.run, argv)
```

```js
import { Scheduler } from "agentkernel-scheduler";

const tools = new Scheduler(2);
export const run = (session, sandbox, argv) =>
  tools.run(session, () => sandbox.commands.run(argv));
```

## Run the complete examples

Start with an **existing disposable Linux sandbox** you control. It must provide `/bin/echo` and `/bin/sh`. The examples call these executables directly, including an intentional `exit 7`. They leave the sandbox running and close the SDK connection. The caller remains responsible for teardown and charges. See the [upstream quick start](https://github.com/opensandbox-group/OpenSandbox/tree/release-1.3.1#quick-start) for provisioning.

Set the following variables in the environment of the client. Keep credentials out of files and command arguments.

| Variable | Value |
| --- | --- |
| `OPEN_SANDBOX_DOMAIN` | Existing server host and port without a URL scheme |
| `OPEN_SANDBOX_PROTOCOL` | `https` by default, or `http` for a trusted loopback fixture |
| `OPEN_SANDBOX_API_KEY` | Credential for that server |
| `SANDBOX_ID` | The sandbox to connect to |

From a checkout, use either client in a fresh environment.

```sh
python -m pip install . opensandbox==1.3.1
python examples/opensandbox/python_demo.py
```

```sh
npm install --no-save --package-lock=false @alibaba-group/opensandbox@1.3.1
node examples/opensandbox/node_demo.mjs
```

The build session submits `prepare` and `suite`. Review submits `review` last. With one slot the observed order is **prepare → review → suite**. Results stay in submission order when collected using gather or Promise.allSettled. The returned nonzero exit code remains visible to your application.

## Verification boundary

[CI](../../.github/workflows/embed.yml) installs both official 1.3.1 clients outside the repository. A loopback fixture provides endpoint discovery for a disposable Docker container running the [pinned upstream execd](https://github.com/opensandbox-group/OpenSandbox/blob/release-1.3.1/docs/releases/1.3.1.yaml). Health checks, argument vectors, command execution, output streaming and exit statuses use that real service. The test creates no cloud resources and does not exercise sandbox provisioning, tenant isolation or the hosted control plane.

Do not submit a background handle when you want to count actual ongoing work. Hold capacity through completion and handle remote cancellation in your own tool code. One scheduler coordinates the calls it sees, even across several sandbox clients. Other processes and machines have independent queues.

## 中文

如果已有 OpenSandbox，只需在执行工具的位置接入上面的代码。多个会话共用一个调度器，按会话标识排队。传入函数或延迟执行的回调，保留原有的返回值、日志和退出码。

完整示例需要你已获授权的临时 Linux 沙箱，要求存在 `/bin/echo` 和 `/bin/sh`。按表格设置域名、协议、密钥和沙箱 ID，然后在仓库根目录选择一种语言运行。示例会关闭 SDK 连接，保留原沙箱，生命周期及费用由调用方管理。单槽下启动顺序为 **prepare → review → suite**，还会故意执行一条退出码为 7 的命令，确认调用方能拿到失败结果。

CI 只模拟端点发现，命令交给固定版本的真实 `execd` 容器。没有验证云端沙箱创建、销毁或租户隔离。需要完全离线的示例可用 [Python](../embed.py) 或 [Node](../embed.mjs)。
