# RFC 001 · AgentKernel 多 Agent 协作内核

[v2 总体架构图](../../roadmap/prd-agentkernel-v2.md#v2-architecture) · [代码从哪里来](reuse.md#origins) · [v2 冻结审查](coverage/README.md) · [交付计划](../../roadmap/prd-agentkernel-v2.md) · [验收规则](../../roadmap/test-spec-agentkernel-v2.md)

**开发预览，尚未在 npm 发布。** 从 [SDK 指南](../../api/README.zh-CN.md)了解安装方式。面向已经能启动 Codex、Claude Code 或其他 Agent 的开发者，核心记录谁在处理、还在等谁、哪次执行的结果有效，以及谁有权接着做。

[接入指南](integration.md) · [接口声明](contract.d.ts) · [状态与恢复规则](semantics.md) · [63 项复用决策](reuse.md) · [验收与停止条件](acceptance.md)

## 为什么值得安装

把两个 PR 交给同一位审查 Agent。第二个先完成，第一个需要作者补充信息。作者回复前，用户换了协调者，平台也重启了一次。这时应用需要回答三个问题。**哪份意见对应哪个 PR？哪个任务可以继续？谁应该收到下一份结果？** 读取最后一条聊天或判断会话是否空闲都不能给出可靠答案。

[Orca 的使用者](https://github.com/stablyai/orca/issues/76712#issuecomment-7986947961)在多人插话时遇到了答复错配。[Paseo 的使用者](https://github.com/getpaseo/paseo/issues/11909#issuecomment-7496506605)自行保存请求 ID 并等待独立确认。[HAPI 的使用者](https://github.com/tiann/hapi/issues/3191)希望从外部按消息编号查结果。这些是需求信号，尚无平台承诺引入此包。

**核心优势的假设**是同一套决策规则能在不同平台复用。一个回复既解开任务等待，也决定是否需要启动新轮次。交接时无需搬走整个会话，已保存的成果仍能按原任务找回。平台保留自己的会话、权限、数据库和执行方式。

**当前实现**　[进程内驱动](../../../packages/runtime/team.js)和[平台入口](../../../packages/core/plan.js)共用同一个决策函数。已有[可运行示例](../../../examples/coordination.mjs)、[SQLite 事务宿主](../../../examples/sqlite/README.md)和[Paseo 插件测试](../../../integrations/paseo/README.md)。SQLite 是示例宿主，Paseo 测试加载真实工具工厂，未运行在线会话。未实现跨平台远程控制或自动迁移第三方会话。

| 使用者 | 最小接入 | 希望省去的工作 |
| --- | --- | --- |
| 两个异步执行函数的小应用 | 注册函数和并发上限 | 依赖队列、问题匹配、等待期间释放名额 |
| 已有调度器的工作台 | 先投影现有状态，只比较建议 | 在多个入口重复判断重试、交接、回执和唤醒 |
| 已有工作流引擎的平台 | 仅对委派出去的 Agent 步骤接入 | 自行处理某次执行与多轮回复的对应关系 |

只需限制回调并发时可沿用现有 Scheduler。已由同一个 Pi Harness 管理全部任务时先试 [Pi Durable](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/test/examples/22-subagent-background.ts#L74-L125)。只需要信箱时先对比 [Agent Relay](https://github.com/AgentWorkforce/relay/blob/6e41f8d6a2baf756a676d9f0c5faaa13a1d64a3e/packages/sdk/src/delivery/runner.ts#L33-L120)。宿主既没有可关联回执又不能增加显式报告时，包只能说明证据不足。

## 核心结构

下图描述 **v1 当前实现**。两种调用方式共用一个确定性决策函数，宿主负责执行。先支持 TypeScript。核心无需守护进程、模型密钥或指定数据库。v2 的多 Agent 协作、按职责接入及调度与执行关系见[总体架构图](../../roadmap/prd-agentkernel-v2.md#v2-architecture)。

```text
小应用 createTeam                         已有平台
函数 Worker + 内存串行提交                 会话服务、事务与发件箱
             │                                 │
             └────── 可信事件 + 状态快照 ───────┘
                              │
                 plan(snapshot, event, context)
                  1. 校验任务归属、执行尝试和停止状态
                  2. 记录结果、匹配答复、解除等待
                  3. 检查名额、挑选就绪任务
                  4. 规划派发、投递、取消或核对
                              │
                    下一状态 + 动作 + 原因
                              │
            宿主原子提交 → 提交后执行 → 回执成为下一事件
```

| 边界 | 所有者 | 约束 |
| --- | --- | --- |
| 任务关系、问题、尝试、负责人版本 | 协作内核 | 迟到的旧结果保留作历史，不能改写当前执行。 |
| 排队与容量 | 每个共享域指定一个准入者 | 小项目由内核选取。已有平台可以保留自己的调度器，由它明确放行。 |
| 正文、凭据、工作区、权限、会话 | 宿主 | 内核只持引用和必要元数据，不能从消息正文取得身份或扩大权限。 |
| 持久化、唤醒与外部执行 | 宿主或内存驱动 | 决策不访问网络、文件、数据库或系统时间。状态、名额和动作在一次事务内提交。 |

**同一动作只有一个执行者。** 平台已有轮末消息投递时，内核只给出关联和投递建议。工作流系统继续管理自己的依赖、定时器和重试。禁止同一任务经两套系统重复占位、重试或唤醒。

## 第一条用户路径

从现有 JS 包的 `agentkernel-scheduler/coordination` 子路径导入。下例的两个执行函数由应用提供。

```ts
import { createTeam } from "agentkernel-scheduler/coordination"

declare function implement(input: string, signal: AbortSignal): Promise<string>
declare function review(change: string, signal: AbortSignal): Promise<string>

const team = createTeam({
  concurrency: 2,
  agents: {
    coder: async t => ({ kind: "done", text: await implement(t.input, t.signal) }),
    reviewer: async t => ({ kind: "done", text: await review(t.input, t.signal) })
  }
})

const fix = await team.delegate({ to: "coder", input: "修复导出时丢失空列的问题" })
const check = await team.delegate({ to: "reviewer", input: await fix.result() })
const verdict = await check.result()
```

`delegate` 登记后返回句柄，`result()` 按任务等待。这里传递的是变更引用或摘要，宿主负责让审查者看到对应版本。[接入指南](integration.md)另有单槽委派、问答和原生事务接入示例。

## 对当前仓库的影响

- 以 GitHub [5ace219 的 JS 入口](https://github.com/xxwtiancai/AgentKernel/blob/5ace2190664d57f5599cbd00b0f07e800680510d/package.json)为基线。根导出、CLI 和 Python 包保持兼容。当前 Node 包仍标为私有，正式分发需另行验证包名和发布物。
- 复用[现有调度器](https://github.com/xxwtiancai/AgentKernel/blob/5ace2190664d57f5599cbd00b0f07e800680510d/sdk/javascript/scheduler.js#L42-L99)的轮转、排队取消和容量调整测试。只有 Promise 覆盖整个操作时才能直接用它约束该操作。不得持槽等待同池子任务，收到远端句柄也不表示名额已归还。
- [本机命令池](https://github.com/xxwtiancai/AgentKernel/blob/5ace2190664d57f5599cbd00b0f07e800680510d/docs/design.md)继续独立工作，无须为安装协作包编译 Go。已有 Paseo 工作流、T3 事务、Orca 信箱和执行 SDK 由各自宿主维护。第一版不新增强制运行时依赖。

## v1 的试点范围

先在内存模式验证单槽委派、两项请求交错和用户停止。再在现有平台上只读比较投递决策，之后才接管一个可关闭的动作类别。优先试点为小型插件与 Paseo 的显式委派。T3 Code、Orca、OpenChamber、Xum 和 Pi Durable 为早期对照。v2 要求 Paseo、T3 Code、Orca 各自实接 L1 并通过 [L2 完整调度接管](../../roadmap/test-spec-agentkernel-v2.md#replacement)，另交付 L3 完整运行时。

若适配器必须重写各平台的状态机，或已有库加小补丁更省事，则保留共用测试和必要的窄模块。具体判断见[验收标准](acceptance.md)。
