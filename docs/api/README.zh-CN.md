# 把调度器嵌入应用

[English](README.md) · [打开 Python 笔记本](https://colab.research.google.com/github/xxwtiancai/AgentKernel/blob/main/examples/quickstart.ipynb) · [体验队列](https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&startScript=start&view=preview) · [OpenSandbox 接入](../../examples/opensandbox/README.md)

**同一个应用里的不同会话共用一个调度器。** 把它放在应用已完成授权、即将执行工具调用的位置。一个对话的多个任务使用同一个会话标识，不同对话用不同标识。不要在每次请求时重新创建实例。

## 安装

适用于 Python 3.10+ 或使用 ES 模块的 Node 18+，没有运行时依赖。以下命令从 GitHub 源码安装开发版。尚未发布到 PyPI 或 npm。需要固定版本时可将整个分支引用替换为审核过的提交哈希。

```sh
python -m pip install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/codex/v2-recovery.zip
```

```sh
npm install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/codex/v2-recovery.tar.gz
```

**v2 开发预览**　[两函数接入](v2.md) · [原生 Python](python-coordination.md) · [SQLite 恢复](sqlite.md) · [客户端能力](clients.md) · [工作台](workbench.md) · [终端](terminal.md)

内存团队可在 Node 18 上运行。持久化示例使用 Node 24，交互终端需要 Linux。两条安装命令都指向同一开发分支。三个宿主已验证部分职责的独立切换，完整调度接管仍在开发。

## 多 Agent 协作

在包含本功能的源码目录，用 Node 18+ 运行 `node examples/coordination.mjs`。其他应用可以安装本次提交的 **Embedded SDKs → sdk-packages** 产物中的 tgz，或者从应用目录执行 `npm install /path/to/AgentKernel`。请使用含 coordination 子路径的版本，原有 Scheduler 仍从包根目录导入。

### 进程内的团队

```js
import { createTeam } from "agentkernel-scheduler/coordination";

const team = createTeam({
  concurrency: 1,
  agents: {
    lead: async ({ input, answers }) => answers.review === undefined
      ? { kind: "ask", to: "reviewer", questionId: "review", text: input }
      : { kind: "done", text: answers.review },
    reviewer: async ({ input }) => ({
      kind: "done",
      text: input.includes("test/") ? "tests included" : "request tests"
    })
  }
});

const a = await team.delegate({ to: "lead", input: "src/export.js" });
const b = await team.delegate({ to: "lead", input: "src/login.js test/login.js" });
console.log(await a.result(), "|", await b.result());
```

两个请求都用了问题名 `review`。工作者提问后让出名额，答复按尝试分别关联。输出为 `request tests | tests included`。

| 操作 | 约定 |
| --- | --- |
| `await team.delegate({to, input, after})` | 返回任务句柄。可选的 after 为前置任务编号数组。 |
| `await handle.result({signal})` | 在工作者外部等待。中止等待不会停止任务。拒绝时返回含 taskId 和 code 的错误。 |
| `await handle.cancel()` | 请求停止。工作者应配合取消信号，退出前仍保留自己的名额。 |
| `team.status(id)` | 读取任务状态，不消费消息。 |
| `await team.send({to, text})` | 给接收者下一轮附上提醒，不主动唤醒。 |
| `team.inbox()`、`await team.reply(id, text)` | 给 `@caller` 的提问带有发问任务、执行尝试和原始委派的 rootTaskId。 |

只有真正拿到结果才返回 `{kind: "done", text}`。需要子任务时可返回 `{kind: "join", children: {build: {to: "builder", input: "..."}}}`。同一次尝试在下一轮取得 `answers.build`。用 undefined 判断是否已有答案，防止恢复时重复执行。不要在持有名额的工作者里直接等待同队子任务句柄。同一函数可能并发处理不同任务。maxDepth 限制子任务嵌套深度，默认为 32，根任务深度为 0。向 @caller 提问不创建子任务。团队在内存中保留本批状态，用完后释放实例。

### 嵌入已有平台

`plan` 只返回下一状态、新增动作和判断原因，不做 I/O。下面的示例输出 `start A`，不会真的启动 Agent。

```js
import { initialSnapshot, plan } from "agentkernel-scheduler/coordination";

const state = initialSnapshot("workspace");
const context = {
  admission: "kernel", capacity: 1, nowMs: 0, eligible: [],
  targets: { review: {
    state: "idle", caps: { routes: ["queue"], lookup: true, dedup: false, cancel: true }
  } }
};
const job = plan(state, {
  schema: 1, scope: state.scope, actor: "lead", id: "request-1",
  fact: { kind: "submit", task: "A", lane: "lead", to: "review", input: "patch/42", after: [] }
}, context);
const batch = plan(job.next, {
  schema: 1, scope: state.scope, actor: "@host", id: "tick-1", fact: { kind: "tick" }
}, { ...context, eligible: ["A"] });
console.log(batch.actions[0].intent.kind, batch.actions[0].intent.task);
```

由宿主认证事件，正文使用受控引用。按作用域、调用者和事件 ID 去重。检查 expectedRevision，在同一事务保存新状态、授权、回执和待执行动作。每次启动前重新计算资格，提交后再认领和复核授权。设置 `admission: "host"` 后，只有显式的 admit 才能启动。接收回执、任务结果和名额归还分开处理。发送后失联时提交 unknown 证据，先核对原动作再决定是否重投。

[类型定义](../../packages/agentkernel/coordination.d.ts) · [SQLite 崩溃恢复](../../examples/sqlite/README.md) · [Paseo 服务端插件](../../integrations/paseo/README.md) · [Pi 扩展](../../adapters/pi/README.md) · [平台接入规范](../architecture/coordination/integration.md)

## Python

```python
from agentkernel_scheduler import Scheduler

queue = Scheduler(limit=4)

async def run_tool(session, sandbox, argv):
    return await queue.run(session, sandbox.commands.run, argv)

async def run_build(session, sandbox, argv):
    async with queue.slot(session, weight=2):
        return await sandbox.commands.run(argv)
```

把异步函数和参数交给 `run`，不要提前调用函数。调度器会转发其余参数，保留 `weight` 关键字。如果工具本身需要 `weight` 参数、需要读完整个流或保留执行机会跨越多个异步步骤，用 `async with queue.slot(...)`。在同一任务内进入和退出。超时控制可用 `asyncio.wait_for` 包住整次调用。

## JavaScript 和 TypeScript

```js
import { Scheduler } from "agentkernel-scheduler";

const queue = new Scheduler(4);

export function runTool(session, sandbox, argv) {
  return queue.run(session, () => sandbox.commands.run(argv));
}

export function runBuild(session, task, signal) {
  return queue.run(session, task, { weight: 2, signal });
}
```

请传入函数。已经创建的 Promise 可能提前启动操作。返回值和异常保留原样。排队时触发 `AbortSignal` 会移除请求。开始执行后，回调接收信号，直到回调结束才归还容量。包内含 TypeScript 类型声明。

## 调度规则

| 接口 | 行为 |
| --- | --- |
| `Scheduler(2)` | 总容量为 2，省略时也默认为 2。 |
| `run` | 一条任务默认消耗 1 单位。权重和上限都必须为正整数。单次请求超过上限会直接报错。 |
| `resize(n)` | 在途任务继续运行，后续按新上限放行。若有排队任务的权重超过新上限，拒绝这次调整。 |
| `status()` | 返回 `limit`、`used`、`running`、`waiting`。前两项为容量单位，后两项为调用次数。 |

- 单会话内按提交顺序启动。有其他会话在等待时，优先让其他会话获得下一次机会。只有一个会话时可以用满容量。轮到大任务但容量不足时，会等到它能启动，期间部分容量可能暂时空闲。
- 获准前取消不调用工具。回调需要等到进程、流或远程任务结束，或自行处理取消和清理。如果只返回后台任务句柄，调度器会立即释放容量。它不会自动重试、销毁沙箱或修改权限。
- 在最外层调度。Python 和 Node 会拒绝在当前调用上下文中嵌套提交到同一个实例，以免死锁。
- 实例只在同一事件循环内共享。Python 的 `resize` 需要在所属事件循环中调用。不同进程各有独立预算。跨进程本地构建可用 [CLI](../guides/agents.zh-CN.md)。SDK 不采样 CPU 或内存，也不提供操作系统级配额和安全隔离。
- 应用仍负责身份、凭据、权限、沙箱生命周期和重试策略。

[Python 示例](../../examples/embed.py) · [Node 示例](../../examples/embed.mjs) · [测试](../../tests/sdk)
