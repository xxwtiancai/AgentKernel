# AgentKernel · 给编程 Agent 平台嵌入的多 Agent 调度与通信库

**定位建议与源码对照 · 2026 年 12 月 29 日**

面向已经有聊天线程、终端或 Agent 执行器的开发者。平台接入自己的 Codex、Claude Code、OpenCode 等会话，AgentKernel 负责按依赖和名额分配任务，让 Agent 互相提问、回复、转交工作，并在任务结束后把结果送回正确的协调者。

目标是开发者用 npm 安装 TypeScript 包，保留原界面、权限、工作区、Agent 客户端、存储和执行方式。小项目可以从两个现成的 Agent 函数起步。成熟平台可以只接入一段调度或通知决策。安装方式与接口均为产品设想，当前未发行该能力。

## 1　用一项真实工作解释价值

用户在平台里提出「修复付款页面的空白问题，加上回归测试，再请另一位 Agent 审查」。平台选定可用的 Agent、工作区权限和并发上限，本例为两个执行名额。

1. 协调者分出实现和复现两项工作。两个 Agent 同时工作，审查任务等待两项产出。代码修改放在独立工作区，由平台决定怎样组装候选版本。
2. 测试 Agent 向实现 Agent 询问接口约定。提问带着任务和问题编号。接收方正忙就排队，常规消息不打断用户当前轮次。测试 Agent 交还执行权后，其名额可供别的工作使用。
3. 实现 Agent 回复，同时用户又发了一条无关消息。系统按问题编号匹配答复，恢复正确的测试任务。
4. 实现任务首次启动失败，第二次成功，第一次的通知随后到达。系统保留历史，仅用有效尝试的结果推进依赖。
5. 用户切换协调者后重启平台。未完任务跟随授权的交接关系。两项结果到齐且宿主已准备好共同版本，才派发独立审查。无法证明已经交付的结果标为待核对，不凭聊天处于空闲状态宣布成功。

这个例子把调度和交流连在了一起。一个问题会让任务等待，一个回答会让它有资格继续，一个有效结果会让下游任务就绪。整条流程都需要知道谁对哪一项工作负责。

## 2　三套平台已经实现了什么

以各仓库读取时的主分支提交为准，不把开发分支能力当成所有已安装版本的行为。用户写的 Parseo 在本文按 [Paseo](https://github.com/getpaseo/paseo) 处理。

### T3 Code　调度、委派与完成通知

- [两种子 Agent](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/docs/user/subagents.md#L3-L24)具有不同控制边界。平台委派可以选择提供方、隔离工作区和关联机器。提供方内部启动的子 Agent 只开放特定观察或控制能力。
- [DelegateLaunches.ts](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/DelegateLaunches.ts#L644-L733)在派发前考虑账号压力、模型配额、工作区占用和父线程轮转。[工作流](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/docs/user/workflows.md#L43-L83)还有并发池、等待和结构化返回。启动名额与等待父任务所经历的整段时间需要分开计算。
- [工具接口](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L100-L138)分别提供委派、查状态和取消。[跨线程发送](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L297-L306)支持根据接收方状态选择追加指令、排队等动作。普通消息与有结果义务的委派应分别建模。
- [完成结果投递](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/Orchestrator.ts#L18669-L18760)会检查父线程、已确认结果和同批通知。[重试路径](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/Orchestrator.ts#L16144-L16197)可复用原 run，[启动恢复](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/Orchestrator.ts#L21836-L21924)也要重新判断哪些结果仍需投递。宿主已有[事件、投影、命令回执与待执行动作共同提交的事务](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/docs/internals/01_architecture.md#L30-L51)。
- **候选接入点**是在 `planDelegatedCompletionDelivery` 旁路计算同一批输入的处理建议，只比较差异。保留宿主事务、Effect 执行层与权限检查。不能把 run ID 当作每次重试都有的新 ID。

### Orca　任务归属、消息与审批

- [编排对象](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/docs/site/content/docs/cli/orchestration.mdx#L30-L38)分为 Run、Task、Dispatch、Message 和决策关卡。Run 保存协调范围和收件箱，协调者显式派人。[任务存储](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/src/main/runtime/orchestration/db/tasks/task-store.ts#L29-L84)检查依赖和父任务归属，计算是否就绪。
- [工作者协议](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/docs/site/content/docs/cli/orchestration.mdx#L164-L194)要求结果关联到本次派发，支持工作者提问、协调者答复，以及在决定前阻塞任务。[生命周期](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/docs/site/content/docs/cli/orchestration.mdx#L215-L227)区分任务有结果、会话休眠和进程已销毁。
- [原生聊天发送](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/src/main/runtime/agent-conversations/agent-conversation-send.ts#L33-L85)与[等待](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/src/main/runtime/agent-conversations/agent-conversation-wait.ts#L48-L95)使用请求回执。原生聊天发送接口拒绝终端，终端工作者可走编排信箱。适配时要尊重这个差别。
- **候选接入点**是读取获准的就绪任务、空闲执行器和预算，给协调者返回下一批建议和等待原因。现有收件箱、工作区与审批仍由 Orca 管理。已有[聊天恢复并发控制](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/src/main/native-chat/agent-session-wire/recovery/structured-agent-session-restart-resume-runner.ts#L5-L74)和[终端恢复限流](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/src/main/runtime/terminal/recovery/rebooted-terminal-turns.ts#L30-L48)，不能把一个信号量当成产品差异。

### Paseo　持久收件箱、订阅与插件

- [收件处理](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/server/src/server/agent/agent-messages/delivery.ts#L567-L579)在提供方接收前保留消息，先保存再派发。[忙碌会话](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/server/src/server/agent/agent-messages/delivery.ts#L1329-L1345)会考虑是否能追加指令及已有用户输入。[重启恢复](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/server/src/server/agent/agent-messages/delivery.ts#L1658-L1679)查询历史，缺少证据时有重新投递的路径。
- [订阅实现](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/server/src/server/agent/agent-subscriptions/index.ts#L228-L242)利用 SQLite 保存订阅，并避免循环等待和无意义的回信。官方[生命周期文档](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/docs/agent-lifecycle.md#L19-L22)说明了等待后代、权限请求和通知循环的处理。
- [工作流包](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/README.md#L1-L11)将存储、执行器、审批和时钟交给平台注入，另外提供内存测试工具。[接口定义](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/src/index.ts#L645-L685)说明同一运行不能由多个进程无协调地推进。这是最有价值的复用候选，也可能已满足一部分小项目的需求。
- **候选接入点**是服务端插件。[工具定义](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/plugin/src/server/agent-tools.ts#L6-L36)能取得当前 Agent、Paseo API 与取消信号。[会话能力和回调](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/plugin/src/server/lifecycle.ts#L190-L259)决定能否附加工具，轮次 ID 也可能为空。先只承诺显式走插件的任务。[提供方内部子 Agent](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/client/src/provider-subagents/index.ts#L19-L20)不能直接视为可独立调度的 Paseo 会话。

## 3　为什么值得单独引入一个包

有开发者在 [Paseo 的讨论](https://github.com/getpaseo/paseo/issues/11909#issuecomment-7496506605)中说，已经自行保存了原请求编号，并另外等待对方确认。[Orca 使用者](https://github.com/stablyai/orca/issues/76712#issuecomment-7986947961)保留了请求 ID，仍需靠消息位置匹配答案，多人插话就会出错。T3 Code 有两个相反的报告，[重试后父任务收不到成功结果](https://github.com/pingdotgg/t3code/issues/65341)，以及[等待配额期间每次重启都重复唤醒父任务](https://github.com/pingdotgg/t3code/issues/64627)。前一个案例有[替身提供方复现记录](https://github.com/pingdotgg/t3code/issues/65341#issuecomment-8058881337)。这些是公开报告，未在本次调研独立复现。

从这些例子出发，新依赖必须帮助平台删掉三处反复出现的判断。

| 平台需要作出的决定 | 可共享的部分 | 必须由宿主决定的部分 |
| --- | --- | --- |
| 派给谁、何时开工 | 依赖、优先级、队列公平、共享名额、等待理由 | 可用账号、额度、机器、执行权限、工作区冲突 |
| 谁在等谁、何时答复 | 任务、尝试与问题的关联，等待、超时、转交和循环检测 | 实际消息通道、会话是否支持追加指令、是否可中断用户 |
| 谁能宣布完成、谁该继续 | 拒绝旧回报、合并唤醒、恢复待核对任务、追踪必要子任务 | 结果来源证明、下游版本、真实进程和会话状态 |

不建议以平台之间互相远程控制为首版目标。一个平台内的两个不同提供方能通过既有会话完成委派和交接，就已经覆盖核心场景。

## 4　建议的包边界

面向小应用提供 `delegate`、`ask`、`reply`、`complete`、`handoff` 和 `cancel`。面向已有平台开放同一个决策函数，既可以挂在现有事务中，也可以仅旁路观察。下列 TypeScript 为接口草图，不是当前仓库可调用的 API。

```ts
// 小应用提供已有的 Agent 适配器和本次任务的执行名额
const team = createTeam({ agents: [codex, claude, reviewer], concurrency: 2 })
const fix = await team.delegate({ to: codex.id, task: "修复付款页空白" })
const test = await team.delegate({ to: claude.id, task: "补回归测试" })

// 宿主须在执行审查前准备共同版本
await team.delegate({
  to: reviewer.id,
  task: "独立审查修复与回归测试",
  after: [fix.id, test.id],
})
```

```ts
// 大平台在现有事务中使用决策函数，提交后沿用自己的执行器
const decision = plan({ snapshot, event, capacity, capabilities, now })
await tx.saveIfCurrent(snapshot.version, decision.next)
await tx.enqueueOnce(decision.actions)
```

- **分清四个标识。** `taskId` 表示要完成的工作，`attemptId` 表示一次执行，`messageId` 标识一次消息，`replyTo` 关联原问题。宿主会话和轮次作为映射保存。若宿主重试会复用 ID，额外记录尝试序号。
- **对交接单独建模。** 新协调者通过权限检查后继承未结问题、必要子任务和结果订阅。旧负责人的指令按交接版本校验。提供方内部的父子关系无需改写。
- **分开记录消息和工作。** 入队、提供方接受、工作者接单和任务完成是不同证据。普通进度消息不要求业务回执。对必须等回答的委派，接收方要显式回报或由宿主提供可靠关联。证据不足时告诉调用者哪一项尚未确认。
- **防止父子任务互锁。** 限制实际运行的轮次，父任务让出执行权后才能把名额交给子任务。工作区独占锁、仍在运行的后台进程另计。拒绝循环依赖，纯通知不产生无限回复。
- **保留宿主权威。** 大平台负责校验发送者、授权与存储，状态和待执行动作同事务提交。版本冲突重新读取，重放按稳定动作 ID 去重。若下游既不支持幂等也不能查证接收，就不承诺外部动作恰好执行一次。小项目默认内存模式不能承诺跨重启恢复。

## 5　复用清单与替代方案

| 候选 | 建议 |
| --- | --- |
| [Paseo workflows](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/package.json#L1-L42) | 先用其宿主接口、[假时钟和内存执行器](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/src/testing.ts#L24-L190)对照依赖、等待和重试。若已能处理固定工作流，直接适配它，暂缓自研 YAML、定时器和工作流引擎。本次核对的是源码，未验证包仓库发行与安装。 |
| T3 Code 与 Orca | 借鉴调度、公平、逐次派发、结果回传和恢复规则。优先从宿主公开接口取证，保留其自有执行层。内部 Effect 服务、SQLite 表和终端桥接代码并非直接可移植的 SDK。 |
| [ACP 子会话](https://agentclientprotocol.com/protocol/v1/subagents) 和 [A2A 任务生命周期](https://a2a-protocol.org/latest/topics/life-of-a-task/) | 能使用已有身份、任务状态、消息和取消能力时直接映射。ACP 子会话由原 Agent 创建和拥有，是否能控制要按能力协商。不要把一条可观察的事件当成可派工的独立会话。 |
| [Agent Relay](https://github.com/AgentWorkforce/relay/blob/main/packages/sdk/README.md#delivery) | 已提供收件箱、投递时机、幂等键和回执。只需要通信时直接比较它。AgentKernel 必须在任务依赖、重试归属、交接和恢复上额外减少平台代码。 |
| [Agentproto](https://github.com/agentproto/ts/blob/main/packages/runtime/README.md)、[Agentbox](https://github.com/rlaope/agentbox) | 已有网关、会话执行或公平调度。目标用户若愿意把会话运行交给第三方，采用现成方案很合理。我们重点争取希望保留自己运行时的开发者。 |
| [已有 AgentKernel SDK](https://github.com/xxwtiancai/AgentKernel/blob/5ace2190664d57f5599cbd00b0f07e800680510d/sdk/README.zh-CN.md#L57-L67) | 保留容量和轮转试验作对照。当前容量随回调返回而释放，不能据此判断长任务已经结束。现有本机命令调度继续独立使用，无须成为 npm 包的前置条件。 |

**代码复用范围。** [T3 Code](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/LICENSE) 和 [Orca](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/LICENSE) 的根许可为 MIT，[Paseo](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/LICENSE#L1-L8) 对自有部分采用 Apache-2.0，第三方部分另计。如后续复制或改编源码，逐文件检查来源，按 [MIT](https://opensource.org/license/mit) 或 [Apache-2.0 第 4 条](https://www.apache.org/licenses/LICENSE-2.0)保留所需声明、许可及适用的改动和 NOTICE 说明。[T3 的商标说明](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/docs/user/faq.md#L24-L26)另行适用。本次只提炼行为并提供原始出处，没有移植上游源码。

## 6　首个验证顺序

1. **Paseo 插件做使用验证。** 只在支持插件工具的会话中，用 `defineAgentTool` 暴露委派、接单、提问和报告。使用 [PaseoApi.agents](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/client/src/index.ts#L1002-L1012) 引用或创建会话，通过 [AgentHandle](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/client/src/index.ts#L944-L999) 发送。要求调用方明确关联工作编号。用同一工作者接收两项任务，在中间插入人工消息与一次重连。每份结果归回原任务，否则明确指出缺少哪份证据。不得从平台的普通聊天中推断所有任务都走过插件。
2. **T3 Code 做独立策略对照。** 用重试后成功和等待重试时重启两种相反场景，比较原有决策与包建议的通知对象、时机和次数。先不改变真实派发。上游已有 [#65507](https://github.com/pingdotgg/t3code/pull/65507) 与 [#64650](https://github.com/pingdotgg/t3code/pull/64650) 两个待审方案，需把原项目直接修复作为对照。
3. **Orca 检查移植成本。** 用已有的 Task、Dispatch 和请求回执构造同一组场景。分别测试聊天和终端，在可证实的能力范围内比较。用 [#76726](https://github.com/stablyai/orca/pull/76726) 的请求与回复关联方案做对照。不能为了接入要求平台再维护一份独立会话库。

**继续投入的条件。** 先在两种宿主上复用同一套任务和消息决策。记录错误匹配、重复派发、丢失唤醒、未确认结果、队列最长等待、必要接入代码与需改动的宿主模块。要能减少维护者自行编写的状态判断，且不能用大量“未知”掩盖缺失的结果。若接入越做越像重写每个平台，或上游修复加已有 SDK 就够用，则保留可复用的测试案例，缩小包的职责。

**交付边界。** [12 个验收场景](AgentKernel-Scenarios.json)是从公开行为提炼的测试设计，包含来源、事件与期望结果。当前只完成源码核对和设计，未接入、未运行这些平台，未进行发布，也未获得任何平台的采用承诺。此稿沿用用户指定的新定位，文件传递可在将来作为任务附件功能单独评估。
