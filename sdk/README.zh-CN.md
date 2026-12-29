# 把调度器嵌入应用

[English](README.md) · [打开 Python 笔记本](https://colab.research.google.com/github/xxwtiancai/AgentKernel/blob/main/examples/quickstart.ipynb) · [体验队列](https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&startScript=start&view=preview) · [OpenSandbox 接入](../examples/opensandbox/README.md)

**同一个应用里的不同会话共用一个调度器。** 把它放在应用已完成授权、即将执行工具调用的位置。一个对话的多个任务使用同一个会话标识，不同对话用不同标识。不要在每次请求时重新创建实例。

## 安装

适用于 Python 3.10+ 或使用 ES 模块的 Node 18+，没有运行时依赖。以下命令从 GitHub 源码安装开发版。尚未发布到 PyPI 或 npm。需要固定版本时可将 `refs/heads/main` 替换为审核过的提交哈希。

```sh
python -m pip install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/main.zip
```

```sh
npm install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/main.tar.gz
```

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
- 实例只在同一事件循环内共享。Python 的 `resize` 需要在所属事件循环中调用。不同进程各有独立预算。跨进程本地构建可用 [CLI](../docs/agents.zh-CN.md)。SDK 不采样 CPU 或内存，也不提供操作系统级配额和安全隔离。
- 应用仍负责身份、凭据、权限、沙箱生命周期和重试策略。

[Python 示例](../examples/embed.py) · [Node 示例](../examples/embed.mjs) · [测试](tests/)
