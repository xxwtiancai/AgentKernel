<h1 align="center">AgentKernel</h1>

<p align="center">
  <strong>在自己的应用里，让多个 Agent 分工、提问并交回结果。</strong><br>
  即使发生等待、交接和重试，也能按任务核对答复。沿用现有的 Agent 客户端和存储。
</p>

<p align="center">
  <a href="https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&amp;startScript=start&amp;view=preview"><b>交互演示 ↗</b></a> &nbsp;·&nbsp;
  <a href="https://colab.research.google.com/github/xxwtiancai/AgentKernel/blob/main/examples/quickstart.ipynb">Python 笔记本 ↗</a> &nbsp;·&nbsp;
  <a href="docs/api/README.zh-CN.md">SDK 文档</a> &nbsp;·&nbsp;
  <a href="docs/README.md">仓库导航</a> &nbsp;·&nbsp;
  <a href="#连接命令行-agent">命令行接入</a> &nbsp;·&nbsp;
  <a href="README.md"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/globe.svg" alt="" width="20" height="16" align="absmiddle"> English</a>
</p>

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/embed.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/embed.yml/badge.svg?branch=main" alt="Embedded SDKs"></a>
  <img src="https://img.shields.io/badge/Python-3.10%2B-315F85?logo=python&amp;logoColor=white" alt="Python 3.10+">
  <img src="https://img.shields.io/badge/Node-18%2B-276749?logo=nodedotjs&amp;logoColor=white" alt="Node 18+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-59636b" alt="MIT"></a>
</p>

[安装 Python 包](#python) · [安装 Node 包](#node-与-typescript) · [OpenSandbox 示例](examples/opensandbox/README.md)

## 两份审查，一个执行位

在这份源码目录用 Node.js 18+ 运行 `node examples/coordination.mjs`。不用构建、模型密钥或后台服务。两个任务都用 `review` 作为问题名。协调者等待时交出执行位，审查者就能运行，两份答复各自回到原任务。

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

输出为 `request tests | tests included`。示例使用确定性的函数，可自行接入已有 Agent。`createTeam` 在内存中协作，`plan` 可以接入平台已有的数据库和发件箱。

[JS 与 TypeScript 接口](docs/api/README.zh-CN.md#多-agent-协作) · [SQLite 恢复](examples/sqlite/README.md) · [Paseo 插件](integrations/paseo/README.md) · [Pi 扩展](adapters/pi/README.md) · [核心架构](docs/architecture/coordination/README.md)

## 单个工具调用的调度

**Python 和 Node** 都可以在已有的工具执行函数外加一层调度。SDK 在应用进程内运行，没有运行时依赖，无需安装 Go、启动服务或修改任何 Agent 配置。

```python
from agentkernel_scheduler import Scheduler

queue = Scheduler(limit=2)

async def run_tool(session_id, sandbox, argv):
    return await queue.run(session_id, sandbox.commands.run, argv)
```

上例沿用应用已有的异步沙箱客户端。一个调度器供所有会话共用，每个会话传入稳定的标识。调度器决定什么时候调用函数，沙箱仍由应用管理。

**日常同时用多个 CLI**，直接看[一次接入 Codex、Claude Code 等客户端](#连接命令行-agent)。

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" alt="" width="35" height="28" align="absmiddle">快速开始

一个空位、两个会话。构建会话先提交编译和完整测试，审查会话最后提交快速检查。点 [**打开交互演示**](https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&startScript=start&view=preview)，完成第一项任务，就能看到审查会话取得下一个空位。你也可以取消任务或改变并发上限。

<p align="center">
  <a href="https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&amp;startScript=start&amp;view=preview"><img src="docs/assets/queue-lab.png" alt="交互队列示例。A1 完成后，B1 在 A2 和 A3 之前启动。" width="810"></a>
</p>

演示使用 SDK 的 JavaScript 调度核心，任务时长由你控制。也可以在源码目录运行 `npm start`。

### Python

```sh
python -m pip install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/codex/v2-recovery.zip
```

<details>
<summary><strong>复制运行 · 无需沙箱或 API 密钥</strong></summary>

```python
import asyncio
from agentkernel_scheduler import Scheduler

async def main():
    queue = Scheduler(limit=1)
    started = []

    async def check(name):
        started.append(name)
        await asyncio.sleep(0)

    await asyncio.gather(
        queue.run("build", check, "compile"),
        queue.run("build", check, "full suite"),
        queue.run("review", check, "quick check"),
    )
    print(" -> ".join(started))

asyncio.run(main())
```

</details>

### Node 与 TypeScript

```sh
npm install https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/codex/v2-recovery.tar.gz
```

<details>
<summary><strong>复制运行 · 保存为 example.mjs</strong></summary>

```javascript
import { Scheduler } from "agentkernel-scheduler";

const queue = new Scheduler(1);
const started = [];
const check = name => async () => { started.push(name); };

await Promise.all([
  queue.run("build", check("compile")),
  queue.run("build", check("full suite")),
  queue.run("review", check("quick check")),
]);
console.log(started.join(" -> "));
```

</details>

两个示例都会输出 `compile -> quick check -> full suite`。

**v2 开发预览**　[两函数接入](docs/api/v2.md) · [原生 Python](docs/api/python-coordination.md) · [SQLite 恢复](docs/api/sqlite.md) · [客户端能力](docs/api/clients.md) · [工作台](docs/api/workbench.md) · [终端](docs/api/terminal.md)

内存团队可在 Node 18 上运行。持久化示例使用 Node 24，交互终端需要 Linux。两条安装命令都指向同一开发分支。三个宿主已验证部分职责的独立切换，完整调度接管仍在开发。

| 你的目标 | 可以直接用的示例 |
| --- | --- |
| 在浏览器里逐步观察会话轮转 | [Python 笔记本](https://colab.research.google.com/github/xxwtiancai/AgentKernel/blob/main/examples/quickstart.ipynb) · [交互演示](https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&startScript=start&view=preview) |
| 调度实际编译和测试进程 | [Python](examples/embed.py) · [Node.js](examples/embed.mjs) |
| 接入已有的 OpenSandbox | [完整示例和验证范围](examples/opensandbox/README.md) · [Python](examples/opensandbox/python_demo.py) · [Node.js](examples/opensandbox/node_demo.mjs) |
| 设置任务权重、取消等待或动态调整上限 | [SDK 接口](docs/api/README.zh-CN.md) |

SDK 的并发预算仅作用于共享该实例的调用。它不会跨进程协调，也不提供安全隔离。下面的 CLI 适用于同机多个独立进程。

## 连接命令行 Agent

Codex 一次提交了 8 个构建，你让 Claude Code 跑一条测试。**AgentKernel** 能把下一个空位让给这条测试，省去等整批构建结束的时间。机器繁忙时，调度器还会根据 CPU 和内存压力收紧并发。

**1. 获取源码**

需要 macOS 或 Linux、Go 1.24+ 和 Make。自动启动接入还需要 Zsh 或 Bash。在普通终端运行以下命令。

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
```

也可以[下载 ZIP](https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/main.zip)，解压后进入 `AgentKernel-main` 目录。

<p align="center">
  <a href="#连接命令行-agent">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@b23760fc71c3be8835bbf465618c5b6409f5b327/docs/assets/queue.svg">
      <img src="docs/assets/queue.svg" width="100%" alt="AgentKernel 演示。Codex 在构建，Claude Code 在测试。第三条命令等到构建结束再启动。">
    </picture>
  </a>
</p>

**只想试用？** 有 Python 3.9+ 就能运行 `make demo`，复现上图的双槽示例。`3/3 done` 表示演示完成，个人设置没有改变。

**2. 一次接入已安装的 Agent**

```sh
make connect
```

会构建 AgentKernel，自动查找 PATH 中已有的下列命令，在 `~/.zshrc` 或 `~/.bashrc` 中加入启动入口。Zsh 需要时还会在 `~/.zprofile` 加入仅对已接入 Agent 生效的路径设置。保留各 Agent 原有的设置和可执行文件。

| Codex | Claude Code | Gemini CLI | OpenCode | GitHub Copilot | Cursor CLI |
| --- | --- | --- | --- | --- | --- |
| `codex` | `claude` | `gemini` | `opencode` | `copilot` | `cursor-agent` |

**3. 新开终端，像平时一样启动。** 例如一个终端输入 `codex`，另一个输入 `claude`。每次启动自动分配会话。在当前仓库分别让两个 Agent 执行 `make -C examples check`，看到 **`AgentKernel active (local)`** 即表示这条命令已接入。

[只选几个或添加其他 CLI](docs/guides/agents.zh-CN.md#一次接入多个-agent) · [Orca 和其他 IDE](docs/guides/agents.zh-CN.md#orca-和其他-ide) · [排查接入问题](docs/guides/agents.zh-CN.md#确认真的接入了)

<details>
<summary>其他方式 · 私有队列或 Codex 与 Claude Code 原生配置</summary>

全新安装时，也可以直接选择下面一种方式，无需先运行 `make connect`。

### 私有队列

```sh
make build
./bin/ak auto install --no-hooks
./bin/ak agent --session review -- sh -c 'make -C examples check'
./bin/ak exec --session tests -- go test ./packages/cli/internal/replay
./bin/ak auto status --json
```

看到 **`AgentKernel active (local)`** 表示检查通过。把 `sh -c 'make -C examples check'` 换成你的 Agent 启动命令即可。`ak agent` 只调度通过 PATH 找到的受支持子命令。`ak exec` 可以单独调度任意命令。[会话标识、后台任务与卸载](docs/guides/agents.zh-CN.md#私有队列)

### 自动接入

在 AgentKernel 目录运行下面这条命令。它会自动构建客户端、更新 Shell 或 Codex 配置，并添加 Claude Code 启动钩子。[查看配置改动](docs/guides/agents.zh-CN.md#配置位置和撤销)

```sh
make auto-install
```

**在 Agent 里确认自动接入已生效**

重启 Codex 或 Claude Code，在客户端里打开 **AgentKernel** 文件夹。新建会话，发一句话。

```text
请运行 make -C examples check 并显示结果。
```

**`AgentKernel active (local)`** 表示这条 Make 命令已进入队列。两种客户端都用的话，分别检查一次。其他常用工具请核对安装输出的 `Tools` 列表。

<details>
<summary>为什么会显示 inactive？</summary>

在普通终端检查会显示未接入。请在重启后的 Agent 新会话里检查，确认没有设置 `AK_AUTO=0`。用 `./bin/ak auto status` 查看 `Tools` 中是否有 `make`。如果后来才安装工具，请重新接入并重启客户端。[排查步骤](docs/guides/agents.zh-CN.md#确认真的接入了)

</details>

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/terminal.svg" alt="" width="35" height="28" align="absmiddle">Codex 和 Claude Code

**回到自己的项目，照常让 Agent 跑构建和测试。** 不用在命令前加 `ak run`，也不用启动服务。原有沙箱仍然生效。

| 让 Agent 执行 | 会发生什么 |
| --- | --- |
| `npm test`、`pytest`、`make build` | 有空位就跑，满了就等 |
| `git status`、`npm install` | 直接运行 |
| `AK_AUTO=0 npm test` | 仅这次跳过排队 |

新安装时，4 核及以上最多同时跑 3 条命令，较小的机器最多 2 条，升级保留原上限。符合条件的 Go 和 Cargo 命令还会调整工具内部并发。[支持的工具](docs/guides/agents.zh-CN.md#哪些命令会排队) · [调整并发数](docs/guides/agents.zh-CN.md#管理队列)

**卸载** · 等任务结束，在普通终端的 AgentKernel 目录运行 `make auto-uninstall`，再重启客户端。

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" alt="" width="35" height="28" align="absmiddle">性能实测

本节数据测量独立进程使用的 CLI。进程内 SDK 尚未进行同类性能对比。

[查看单条命令与 Hostslot、Ripsaw、直接执行的对照结果](docs/benchmarks/scheduler-comparison.zh-CN.md) · [实验代码](benchmarks/local_schedulers.py)

**构建正忙，另一个会话要等多久？** 我们同时启动 8 条增量构建和测试命令，80 毫秒后从第二个会话提交一条短测试。下表是这条测试从请求到完成的中位耗时，每个平台做了 18 组配对。

| 运行器 | 未安装 | 旧版双槽 | 新版默认 |
| --- | ---: | ---: | ---: |
| Linux · 4 核 | 616 ms | 2,052 ms | **447 ms** |
| macOS · 3 核 | 1,456 ms | 4,540 ms | **640 ms** |

与旧版相比，Linux 整批任务耗时缩短 5.11%，峰值 RSS 增加 27.20%。macOS 整批耗时的变化没有定论。与未安装相比，两边的整批耗时都更长，前台延迟和采样内存峰值都更低。实验使用 GitHub 托管运行器上的真实 Go 进程，模拟两个会话的身份。

[查看三个场景、CPU、内存和 95% 区间](docs/benchmarks/auto-performance.zh-CN.md) · [GitHub Actions 原始记录](https://github.com/xxwtiancai/AgentKernel/actions/runs/52434705436)

<details>
<summary><strong>历史双槽交接实验 · 2026-12-27</strong></summary>

**空出位置后，下一条命令多久能启动？** 我们让两个任务同时运行，记录其中一个结束到下一个开始的时间。每个平台在同一台机器上做了 60 组新旧版本对比。

<p align="center">
  <a href="docs/assets/handoff.zh-CN.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@cd2ceb3101955f66e96b278ecc4f87b69620ed7b/docs/assets/handoff.zh-CN.svg">
      <img src="docs/assets/handoff.zh-CN.svg" width="100%" alt="双槽交接 P95 在 Linux 上从 26.514 降至 6.459 毫秒，在 macOS 上从 41.572 降至 16.982 毫秒。">
    </picture>
  </a>
</p>

12 个 Git 检查的总耗时中位数在 **Linux 上缩短 32%**，在 **macOS 上缩短 17.74%**。这项测试只衡量本机命令的执行时间。

[数据与置信区间](docs/progress.zh-CN.md) · [测量方法](benchmarks/README.md#local-agent-handoff) · [运行记录](https://github.com/xxwtiancai/AgentKernel/actions/runs/52129652384)

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" alt="" width="35" height="28" align="absmiddle"> 进阶用法

如果多个任务读写同一份构建产物，或希望短检查优先执行，可以选用[共享池](docs/guides/usage.zh-CN.md)。它支持具名锁、按会话计算 CPU 用量和交互优先。

<details>
<summary><strong>在临时池里试用文件互斥</strong></summary>

在仓库目录构建后端并运行锁演示。macOS 还需要 Xcode 命令行工具。第一次构建会下载指定版本的 Ripsaw 源码。

```sh
make setup
./examples/lock-demo
```

<p align="center">
  <a href="examples/lock-demo">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/lock-demo.svg">
      <img src="docs/assets/lock-demo.svg" width="100%" alt="构建任务持有 target 锁，检查任务等待。锁释放后，检查任务取得锁并读出 ready。">
    </picture>
  </a>
</p>

读取任务等到写入方释放 `target` 后才读到 `ready`。只有当所有客户端与服务端的[权限及沙箱规则一致](SECURITY.md#trust-boundary)时，才能使用 `--trust-pool`。

[双终端实操](docs/guides/usage.zh-CN.md) · [接入示例](examples/launchers.md) · [服务配置](docs/operations.md) · [工具适配](docs/adapters.md)

</details>

<details>
<summary><strong>共享池实测 · RC2 与调优原版 Ripsaw</strong></summary>

这组独立实验使用 200 毫秒配置。RC2 在一台繁忙的 Apple 芯片 Mac 上完成了全部 4,230 条受管命令。吞吐提高了，但两项独立前台探针的延迟增幅都超过了 5% 目标。

<p align="center">
  <a href="docs/assets/benchmarks.zh-CN.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/benchmarks.zh-CN.svg">
      <img src="docs/assets/benchmarks.zh-CN.svg" width="100%" alt="对比调优原版 Ripsaw，双任务和持续负载吞吐分别提高 7.65% 和 7.90%，短任务等待与交互返回 P95 分别降低 59.28% 和 51.43%，独立前台探针 P95 分别升高 6.18% 和 13.92%。">
    </picture>
  </a>
</p>

<p align="center">
  <a href="docs/assets/intervals.zh-CN.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/intervals.zh-CN.svg">
      <img src="docs/assets/intervals.zh-CN.svg" width="100%" alt="六项指标相对调优原版 Ripsaw 的配对变化及 95% 置信区间，前台探针的两项区间均跨过 5% 上限。">
    </picture>
  </a>
</p>

[完整报告](docs/benchmarks/performance.zh-CN.md) · [原始记录](benchmarks/results) · [复现步骤](benchmarks/compare.md)

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/flag.svg" alt="" width="35" height="28" align="absmiddle">项目进度

**开发预览版** · macOS 和 Linux · [开发进度](docs/progress.zh-CN.md) · [变更记录](CHANGELOG.md) · [参与贡献](CONTRIBUTING.md) · [安全说明](SECURITY.md)

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-1.24%2B-087e91?logo=go&amp;logoColor=white" alt="Go 1.24+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-dd5125" alt="MIT"></a>
</p>

<sub>本项目独立开发，与 <a href="https://github.com/thrashr888/agentkernel">thrashr888/agentkernel</a> 无关。</sub>
