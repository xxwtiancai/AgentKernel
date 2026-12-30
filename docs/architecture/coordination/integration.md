# 平台如何接入

[架构首页](README.md) · [类型定义](../../../packages/agentkernel/coordination.d.ts) · [故障语义](semantics.md)

下列示例使用开发版 SDK。`declare` 表示应用自己提供的对象。可直接试用[内存示例](../../../examples/coordination.mjs)或检查[SQLite 与 Paseo 串联测试](../../../integrations/paseo/recovery.test.mts)。列出的平台接入点仍需平台方授权和适配。

## 选最薄的入口

| 你已经具备什么 | 你需要提供什么 | 可以获得什么 |
| --- | --- | --- |
| 能等待到最终答案的异步函数 | 每个 Agent 一个 Worker | 内存任务、依赖、问答、取消请求与按任务取结果 |
| 只能观察已有任务或聊天记录 | 可信事件到 Snapshot 的映射 | 只读比较派发、等待与回报建议。不能发消息或阻塞已有执行。 |
| 已有事务、队列、执行器 | 投影、带版本的原子提交、执行器回执 | 按既有数据库恢复任务，可分动作逐步启用 |
| 只能向终端写入按键 | 增加显式接单或结果通道，否则只观察 | 最多报告输入已交给终端。不能推断已读、任务成功或有权中断。 |

### 1. 小项目只提供执行函数

[首页示例](README.md)适合一次调用就返回最终结果的 Agent。以下演示真正需要协作的地方。**只有一个执行位**，协调者要请审查者检查代码，又必须留出执行位给对方。

```ts
import { createTeam } from "agentkernel-scheduler/coordination"

declare function inspectVersion(ref: string, signal: AbortSignal): Promise<string>

const team = createTeam({
  concurrency: 1,
  agents: {
    lead: async ({ input, answers }) => {
      const review = answers["review"]
      if (review === undefined) {
        return { kind: "ask", to: "reviewer", questionId: "review", text: input }
      }
      return { kind: "done", text: review }
    },
    reviewer: async t => ({
      kind: "done", text: await inspectVersion(t.input, t.signal)
    })
  }
})

const [first, second] = await Promise.all([
  team.delegate({ to: "lead", input: "patch-A" }),
  team.delegate({ to: "lead", input: "patch-B" })
])
const reports = await Promise.all([first.result(), second.result()])
```

- `ask` 结束当前轮次，驱动记录问题并交还名额。接收者通过 `turn.question` 知道这是有答复义务的任务，完成文本自动关联原问题。原 Worker 以带答案的 Turn 再次进入，调用方必须在重复外部操作前检查已取得的答案。
- `review` 是本次尝试内的局部名称。驱动给每个问题分配独立编号，并将其绑定到原任务与尝试。`join` 同样以局部名关联多个子任务，全部成功后才再入。局部名在本次尝试内不可重复。
- 保留目标 `@caller` 用于向应用提问。只有应用从 `team.inbox()` 获得的待答问题可以用 `team.reply(id, text)` 回答。普通 Agent 消息无权完成用户审批。
- `send` 返回登记编号。普通提醒进入收件人的 `notes`，默认留到下一轮，不自动唤醒空闲会话。要请求工作请用委派或提问。
- `result({signal})` 中止的是本次等待，`cancel()` 才请求停止工作。成功返回文本。等待被打断、失败、取消、必要前置或孩子失败、证据不足时，分别以带 taskId 的 ResultError 拒绝，code 为 wait_aborted、failed、cancelled、dependency_failed 或 uncertain。内存模式不自动重试，应用可另行提交新任务。内存模式退出即丢失状态。
- 对只返回远程作业 ID 的 API 不要塞进 `done`。接收端能够在同一函数内等待最终结果时可封装为 Worker，否则选下面的平台入口。

对于 Pi，参见[单文件扩展](../../../adapters/pi/README.md)。只用已有的两个检查函数，协调者在单槽内等待并汇总。内存团队的 maxDepth 默认为 32，根深度为 0。它限制嵌套派生，不能代替整轮费用或时长预算。

### 2. 先在现有平台做只读比较

```ts
import { plan, type Snapshot, type Event, type Context } from "agentkernel-scheduler/coordination"

export function preview(state: Snapshot, event: Event, context: Context) {
  const { actions, reasons } = plan(state, event, context)
  return { proposed: actions.map(a => a.intent.kind), reasons }
}
```

只给决策函数提供从已有事务或脱敏记录构建的快照。记录建议、宿主实际选择及原因，不调用执行器、不消耗消息、不更改回执。若现有系统没有独立回执，输出未确认。选择接管某类动作之前，必须先核对两边的事件时点、容量口径、权限和终态定义是否一致。

### 3. 复用宿主的事务与发件箱

```ts
import { plan, type Snapshot, type Event, type Context, type Decision } from "agentkernel-scheduler/coordination"

interface HostTx {
  // 已处理返回原回执。键相同而业务内容不同则报冲突。
  previous(event: Event): Promise<{ revision: number } | undefined>
  read(scope: string): Promise<{ snapshot: Snapshot; context: Context }>
  // 一次写入版本、名额、消费凭证和动作。冲突则整个事务回滚。
  commitDecision(event: Event, decision: Decision): Promise<{ revision: number }>
}
declare function transaction<T>(run: (tx: HostTx) => Promise<T>): Promise<T>
declare function authorize(tx: HostTx, event: Event): Promise<void>

export function onEvent(event: Event) {
  return transaction(async tx => {
    await authorize(tx, event)
    const previous = await tx.previous(event)
    if (previous) return previous
    const { snapshot, context } = await tx.read(event.scope)
    return tx.commitDecision(event, plan(snapshot, event, context))
  })
}
```

这是宿主接入所需的行为约束，不要求宿主改表名或实现新的数据库产品。Snapshot 是事务中读取的逻辑视图。可把新增字段放在现有任务元数据，已有队列表直接投影成 pending。提交时按 ID 增量更新，禁止用陈旧快照覆盖整张平台表。事务有冲突时从读取开始重试。执行器仅从成功提交的动作取走工作。

**选一个准入者。** 已有调度器选择 `admission: "host"`，就绪建议由宿主读取，宿主发放名额时提交 admit。继续使用原执行器消费本次启动意图，不能再调用一次原来的“新建任务”。已有执行只是恢复观测时，直接投影宿主的任务和尝试记录。需要内核决定队列次序的项目才用 `"kernel"`。

### 4. 首批平台的真实接入边界

#### Paseo · 可选插件优先

在[会话打开钩子](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/plugin/src/server/lifecycle.ts#L203-L259)中检查 `capabilities.tools` 与 `disabledTools`。仅在获准会话用 [defineAgentTool](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/plugin/src/server/agent-tools.ts#L6-L36) 暴露显式委派、提问、答复和报告。以调用上下文的 agent.id 识别行为人，禁止从模型传入的正文提取可信身份。

```ts
// 这段是宿主方法的最小结构类型，用于说明“只发一次，等待另一路证据”。
type PaseoPort = {
  agents: { ref(id: string): { send(text: string, opts: {
    activeTurnBehavior: "queue"
  }): Promise<void> } }
}

export async function queueOnce(paseo: PaseoPort, target: string, envelope: string) {
  await paseo.agents.ref(target).send(envelope, { activeTurnBehavior: "queue" })
  return { state: "awaiting_evidence" } as const
}
```

这段只说明提供方调用边界。目标会话须事先获准，envelope 仅含经批准的任务描述和关联标识。[send 返回 void](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/client/src/index.ts#L945-L989)，不能据此生成任务成功事件。上层通过插件显式回报关联尝试，或使用已有的[服务端消息回执](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/server/src/server/agent/tools/paseo-tools.ts#L2502-L2551)核对提交。若插件拿不到足够信息，就停止在“待核对”，不自动重发。不能把 [Paseo 内部的原生子会话](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/client/src/provider-subagents/index.ts#L19-L20)当成独立可控工作者。

#### T3 Code · 服务端只读对照优先

直接从[既有投影和事务](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/docs/internals/01_architecture.md#L30-L51)构造输入，在 [planDelegatedCompletionDelivery](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/Orchestrator.ts#L18669-L18760)旁边比较是否唤醒、合并、延后或忽略。不要调用 [task_status](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L100-L124)来模拟只读观察，读取完成摘要可能标记投递。也不能假设外部 MCP 客户端有权使用内部委派工具。[重试可能复用 run](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/Orchestrator.ts#L16144-L16197)，需从业务重试事件另分配 attemptId。

#### Orca · 现有编排对象直接映射

将 Run 映射到协作范围，Task 映射到工作，Dispatch 映射到尝试，沿用[现有工作者完成协议](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/docs/site/content/docs/cli/orchestration.mdx#L164-L179)。多个 Run 竞争同一主机容量时让 Orca 统一发放名额。原生聊天用[原请求回执](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/src/main/runtime/agent-conversations/agent-conversation-wait.ts#L48-L95)，终端走编排收件箱。终端写入和聊天接单不能互换。先比较就绪任务和对应答复，不在钩子中伪造全局调度权。

#### Go、Rust、Swift 平台 · 先共享场景

第一步采用相同事件和预期结果，在原测试环境回放。无需安装 Node 进程。只有第二个非 TypeScript 宿主愿意采用时再评估跨语言绑定。已有协议可映射 [ACP 子会话](https://agentclientprotocol.com/protocol/v1/subagents)、[A2A 任务](https://a2a-protocol.org/latest/topics/life-of-a-task/)和 [MCP Tasks](https://modelcontextprotocol.io/extensions/tasks/overview)。外部句柄的生命周期继续由原提供方定义。

## 上线与回退

按域和动作类型开关，先观察结果通知，再单独考虑派发。切换点先停止旧路径领取新动作，核对在途任务并写入归属版本，然后启用新路径。回退时先禁止新决定，保留旧回执和未核对项。已经发送的工作只能通过原动作查证，不能把整张队列重新导入。若无法让原生通知和新动作互斥，保持只读。
