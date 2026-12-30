# AgentKernel 定位讨论稿

**建议做一个可嵌入的 Agent 任务执行库。开发者用它把一次任务启动的命令、子任务和临时服务放在一起管理。用户按下停止，应用能知道哪些工作已经结束，哪些还在运行，哪些暂时无法确认。**

已明确的产品形态是可以直接安装、在现有项目中使用的包。下面的核心能力是待验证的提案。现有实现以 [GitHub 主分支 5ace219](https://github.com/xxwtiancai/AgentKernel/commit/5ace2190664d57f5599cbd00b0f07e800680510d) 为准。

## 开发者为什么愿意装

一个做网页检查的 Agent 启动开发服务器，再让 Playwright 打开 Chromium。用户中途点了停止，准备让另一个 Agent 修复代码。应用要决定三件事。

1. 刚才的测试还会写文件吗？占用的端口和浏览器能释放吗？
2. 服务器是这次检查临时启动的，还是开发者本来就开着的？能只停掉前者吗？
3. 执行端断线后，这次检查到底结束没有？现在重新派发，会不会同时跑两份？

处理这些问题的代码通常散在工具函数、超时回调、异常处理和应用退出逻辑中。Agent 的特殊之处在于，它会在运行时临时决定调用哪些工具、派生多少工作、何时重试。应用事先很难列出所有需要收尾的对象。

**安装的理由要在第一个 Agent 上成立。** 小项目能少写进程管理和异常清理代码。大项目能把同一套规则用在多个用户、工作进程和已有沙箱上，并保留各自的权限与隔离方式。

## 已有证据和缺口

| 公开记录 | 对产品的启发 |
| --- | --- |
| [Codex 用户搭建的独立审查流程](https://github.com/openai/codex/issues/15379#issuecomment-6388032797)中，任务完成或取消后仍观察到后台写入。另有[浏览器进程残留两天以上的报告](https://github.com/openai/codex/issues/15379#issuecomment-5970813872)。 | 应用交给下一步的是一个确定的版本。把代码固定在 Git 提交上能解决版本问题，仍需单独处理继续运行的进程。 |
| [OpenHands 的问题报告](https://github.com/OpenHands/OpenHands/issues/17732)记录了命令返回后，容器内仍有八个进程持续占用 CPU。[OpenCode 的需求](https://github.com/anomalyco/opencode/issues/76090)还要求允许用户指定哪些服务应保留。 | 归属要精确到任务。清理时不能把同环境内其他任务和用户保留的服务一起停掉。 |
| [Orca 的重启报告](https://github.com/stablyai/orca/issues/37909)描述了旧会话仍在运行，新进程又恢复同一会话的情况。 | 跨进程恢复需要可查询的执行身份。断线时不能默认任务失败并重跑。 |
| [AgentKernel SDK](https://github.com/xxwtiancai/AgentKernel/blob/5ace2190664d57f5599cbd00b0f07e800680510d/sdk/README.zh-CN.md#L63-L67)按回调结束归还容量。[现有 OpenSandbox 示例](https://github.com/xxwtiancai/AgentKernel/blob/5ace2190664d57f5599cbd00b0f07e800680510d/examples/opensandbox/README.md#L49-L55)把后台任务和远端取消留给调用方。 | 可以保留已有的公平排队能力。下一步要验证，能否让应用省掉自己追踪实际执行状态的代码。 |

这些记录证明不同项目遇到过相似问题。它们没有证明问题在当前各版本仍可复现，也没有证明维护者愿意引入这个包。

## 开发者会怎样用

把接入点放在应用现有的工具执行函数。下面是拟议的 TypeScript 接口草图，省略了包名，尚不可运行。

```ts
const kernel = new AgentKernel()

const result = await kernel.task({ signal, timeoutMs: 60_000 }, async task => {
  const server = await task.start(["npm", "run", "preview"])
  await server.ready({ port: 4173 })
  return task.exec(["npx", "playwright", "test"])
})
```

应用负责选择和授权命令。库负责记录这次任务实际启动了什么、传播截止时间和取消请求、收集退出结果。服务器就绪检查须能识别本次启动的服务，不能把碰巧已占用端口的别人的服务当成自己的。

| | 独立应用 | 已有 Agent 平台 |
| --- | --- | --- |
| 接入 | 安装版本明确的包，替换启动工具的那一处函数。默认本机执行，无需改 Shell、配置 Agent 或启动常驻服务。 | 在现有执行器接入同一个任务接口。沿用已有身份、权限、沙箱和日志系统。 |
| 生命周期 | 同一任务的临时服务在检查结束或取消后由库收尾。显式保留的对象转交调用方。 | 借助执行端提供的稳定 ID、查询与停止能力，重连后核对原任务。无持久记录时不宣称支持崩溃恢复。 |
| 能力边界 | 只管理通过库启动且能确认归属的工作。本机进程组不能保证兜住所有脱离进程组的子进程。 | 按后端能力报告确认程度。共享沙箱中无法单独终止某次任务时，不销毁整个沙箱。 |

业务结果和清理结果分开返回。例如测试已经失败，浏览器也已退出，但远端服务失联。调用方应能同时看见这三件事。无法确认时保留执行标识，交由调用方继续查询。停止进程也无法撤销已经发生的外部写入。

## 和现有工具如何配合

- [Anthropic Sandbox Runtime](https://github.com/anthropics/sandbox-runtime#as-a-library) 能包装命令并限制文件和网络访问。[OpenSandbox](https://github.com/opensandbox-group/OpenSandbox) 提供隔离环境和生命周期接口。借鉴前者的安装与嵌入体验、后者从本地到已有基础设施使用同一套 API 的方式。隔离交给它们。
- [Execa](https://github.com/sindresorhus/execa/blob/main/docs/termination.md) 已支持取消子进程，[AgentBox](https://github.com/TwillAI/agentbox-sdk) 已能追踪 Claude Code 的后台任务。[OpenSandbox 隔离会话](https://github.com/opensandbox-group/OpenSandbox/blob/main/docs/guides/isolation-sessions.md) 也提供自动清理。只需要这些能力的项目可以直接用它们。
- 值得验证的增量是让开发者只声明一次任务范围，在不同执行环境里都能准确知道哪些工作已经停止、哪些应保留、哪些还需处理。现有调度器可以在确认资源归还后再放行其他任务。暂缓新控制台、更多 CLI 接入、模型编排和自建沙箱。

## 第一个值得公开的验证

先让一个外部开发者可以在干净项目中从正式包入口复现下面的例子。不要要求安装整个仓库或提供模型密钥。

**A 在跑网页检查，B 在同一台机器上工作。取消 A 后，B 照常完成，A 的临时服务器和浏览器退出，原有服务保留。** 再模拟 A 的执行端断线，观察是否误报已清理或重复执行。

| 对照 | 看什么 |
| --- | --- |
| 本地原生子进程管理或 Execa，加上正确的取消和清理逻辑 | 相同故障下的残留进程、取消后写入、误杀、确认停止的 P95 时间、需要维护的清理代码。 |
| 每任务一个原生隔离会话，按官方推荐方式清理 | 同样的检查能否通过，正常任务耗时、资源占用和项目接入步骤有何差异。 |
| 现有 AgentKernel 与拟议方案 | 回调结束和真实工作结束是否一致。用独立观察者核对进程、端口、文件变化和执行次数，单独报告未知状态比例。 |

**继续投入的条件**是同一套接口能在一个小应用和一个已有平台中实用，让它们删掉重复的清理逻辑，或可靠解决原生方案可复现的遗漏。误杀无关任务、把未知报成已停止，都算失败。若标准工具和原生沙箱同样可靠且接入同样简单，就停止扩大这个方向。最有说服力的采用证据是外部维护者愿意长期保留这个依赖。

**发行注意**　当前 [Node 清单](https://github.com/xxwtiancai/AgentKernel/blob/5ace2190664d57f5599cbd00b0f07e800680510d/package.json#L1-L6) 标记为私有，[仓库文档](https://github.com/xxwtiancai/AgentKernel/blob/5ace2190664d57f5599cbd00b0f07e800680510d/README.zh-CN.md#L49-L109) 介绍的是 GitHub 开发版安装。PyPI 的 [agentkernel](https://pypi.org/project/agentkernel/) 已属于 Open Agent Kernel。正式发行前需选定无歧义的包名。
