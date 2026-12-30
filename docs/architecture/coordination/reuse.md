# 复用决策 · 63 个项目怎样影响 AgentKernel

[v2 冻结审查](coverage/README.md) · [交付计划](../../roadmap/prd-agentkernel-v2.md) · [验收规则](../../roadmap/test-spec-agentkernel-v2.md)

[架构首页](README.md) · [状态规则](semantics.md) · [接入指南](integration.md)

v2 计划优先复用已有实现。先看[代码取舍](#origins)，再查各项目的行为与对照。下文区分已声明的公开接口、可移植源码与仅供验收的上游行为。当前只读核查，未引入新依赖、移植代码或执行第三方发布物。

**三种模式的复用边界。** 下文复用原调度、工作流推进和步骤重试的选项适用于原生对照和 L1 未接管部分。L2 的[K01 至 K08](../../roadmap/agentkernel-v2-capabilities.md#takeover) 必须由包决定。即使原生判断只有几行，保留时也只能作为最终安全约束，不能再排序、另选、唤醒或触发业务重试。可复用存储、索引、时钟、信箱、步骤定义、检查点和执行器，前提是可关闭其自主选择并验证指定决定。否则必须拆分或记录受阻。L3 默认提供完整能力。

<a id="origins"></a>

## G0-04 · 哪些代码值得拿来用

先看[路线取舍](../../roadmap/prd-agentkernel-v2.md#origins)。本仓现有任务图和决策负责推进。三家的实现有三种不同用法。能调用公开入口就按版本调用。只需算法时按最小范围移植并保留来源。要读写进程、表和账号的部分，保留宿主的执行与约束，从中分离调度判断。只借用反例的部分不记源码复用。

### 先复用哪几段

| 已有实现 | 使用位置与边界 | 省去什么 |
|---|---|---|
| [Orca](coverage/orca.md#reuse-code) 的后继寻址、消息优先级、报告准入及观察投影 | 前两项接到消息寻址与分批。报告拒绝条件只做准入，观察投影只解释状态。原始证据由拥有进程的一端产生 | 免去按每个宿主重写追发链、同级排序和停止中的拒报规则 |
| Orca 的同步 SQLite 事务辅助函数 | 原生已有实现时原位调用。L3 的 SQLite 驱动只取嵌套事务和回滚逻辑 | 避免示例直接开启事务与调用方外层事务冲突，保留原始写入错误 |
| [T3 Code](coverage/t3code.md#reuse-code) 的窗口状态转换与机器选择 | 作为明确启用的兼容策略。按账号读压力事实，按授权目标与测量时间打分。跨池和多域公平另验 | 避免带入 Effect 服务、账号查询和客户端状态库 |
| [Paseo](coverage/paseo.md#reuse-code) 的工作流定义、状态路由和退避 | 按版本调用公开的定义入口。仅从内部文件裁出必要的纯函数。执行端复用原生 runner，调度权保持唯一 | 不再自建同义 DSL、YAML 解析器和一套独立的步骤重试循环 |

采用顺序按单项决定。现有业务调用已足够就沿用。达到相同行为时，优先稳定公开入口，其次已有本仓实现，再选可独立验证的小段移植。引入一个大依赖只为获取一个比较器时，比较安装负担和升级改动后再定。对一个相同条件只保留一个生产实现。L2 原生操作须按包的已提交决定执行，不能通过封装旧选择器取得调度权。

### 三个需要自己补齐的连接点

| 缺口 | 最小自研责任 | 明确沿用 |
|---|---|---|
| 两个同文任务在同一会话交错，提供方可合批 | 受管命令、原生接收子集、调用身份、尝试和产物版本的可信绑定。证据不足时只允许核对 | 原账号、信箱、消息传输和真实产物。没有可靠来源仍阻塞 HP15，不能按模型复述的编号补造 |
| 不同队列争用同一资源 | 统一候选、资源事实和游标，生成可核销的整组申请。预留冲突重算，未证实的占用继续计入 | 原生配额与互斥、位置顺序和回执。相同资源只扣一次 |
| 重启、撤权、改派与切换同时发生 | 按作用域和代次交还待办、许可及未决效果。旧写方不能继续发起动作 | 已有事务、检查点、外部查询和真正的停止能力 |

这些是本轮发现尚无一份可直接套用的组合实现的地方。其他功能仍按 [20 个模块的职责](coverage/delivery.md)交付。新增通用实现前，先记录现有候选缺少哪条必要语义和可观察的反例。

### 如何复核代码取舍

[逐符号抽取表](evidence/source-reuse.tsv)列出三家 53 个上游样本和 12 个本仓样本。上游计 17 个优先保留函数体的候选、22 个需拆分改造、8 个通过公开入口使用（3 个生产导出、3 个测试导出、2 个经校验接口间接调用）、4 个留在原端、2 个仅作对照。每个样本只记主要处理方式。样本表的 41 个源文件与 G0-03 的 41 组替换入口是不同集合，不能一一等同。按函数抽取仍要带齐相关常量、辅助函数和类型映射。表中的测试专用入口不能进入生产路径。样本含同一文件中的多个函数，不能相加估计删码，也不是替换覆盖分母。

| 从哪个文件起读 | 相对静态引用可达文件数，含起点 | 可以据此做出的判断 |
|---|---:|---|
| Orca 后继寻址 `worker-follow-up-plan.ts` | 1 | 运行时只需要提供查询事实，仍要验键的作用域、缓存和环 |
| Orca 认领 `task-start-claim.ts` | 382 | 整文件依赖会穿过远端、任务和派发存储。可以只提取判断，不应假设要搬 382 个文件 |
| T3 的 `DelegateLaunches.ts` | 33 | 另有 11 个直接非相对说明符。独立提取压力转换比引入完整服务更适合内存使用者 |
| Paseo 的工作流 `internal/machine.ts` | 2 | 可连同路由函数抽取。这里不包含完整引擎的计时或数据库实现 |
| 本仓 `packages/agentkernel/coordination.js` | 4 | 对应导出、任务图、决定与内存运行时。它只代表 v1 的已有起点 |

2026-12-30 读取固定主样本和当次上游提交，两者的完整提交号都在表内。按表中路径，用 TypeScript 6.0.3 的语法树按名称找到对应函数、方法、变量声明或类，行号从 1 起，两端均含。文件摘要取原件字节，符号摘要取声明 `getStart` 至 `getEnd` 的 UTF-8 文本，均为 SHA-256。整文件记录用文件摘要。本仓取提交 e9a985b 对应的原有实现。未导入、构建或执行项目代码。

从每个样本的**所在文件**出发，沿静态 import 和带来源的 export 递归，排除显式纯类型声明及仅含类型的具名导入导出。明确只取相对静态引用。相对路径优先按同名 TS 源解析，再按原路径、脚本扩展和目录 index 解析。路径去重，循环只算一次。其余说明符包括内建模块、别名与工作区包，分别计数且不展开。动态导入和 require 只计调用点。本方法既包含未用导出引入的文件，也遗漏跨包与注入依赖。它只说明整文件复制会触及什么，不能证明函数无副作用、来源成熟程度或维护成本。

### 升级和交付物

- 每个实际移植单元随发行物保存仓库、提交、路径、涉及声明、摘要、许可证、必要署名、改动和对应测试。逐文件核实适用条款和第三方例外。许可与运行环境尚不明确时保留阻塞。当前没有复制第三方实现、安装新依赖或运行候选。
- 升级先比较所取函数与它依赖的类型、常量、调用者和上游用例。遇到符号未变但调用契约改变也要重验。每个行为只维护一份差异记录。拒绝为相同规则长期维护按宿主名分叉的副本。
- 公开包复用仍计版本约束、依赖体积与适配成本。复制到本仓的实现按自有维护负担计费，独立列出公共代码和宿主专用代码。只复制源码再换路径不计净删除。详见[实现来源验证](../../roadmap/test-spec-agentkernel-v2.md#origin-check)。

## 宿主原位复用与对照

| 现有能力 | 接入决策 | 保留条件 |
| --- | --- | --- |
| [现有 Scheduler](https://github.com/xxwtiancai/AgentKernel/blob/5ace2190664d57f5599cbd00b0f07e800680510d/sdk/javascript/scheduler.js#L42-L99) | 保留根入口和工具执行路径。内存驱动可从现有源码提取不依赖 Promise 的分组选择规则，并在原测试上做回归。 | 先锁定原先的轮转、权重、取消和嵌套语义。纯函数不能包裹会在 finally 中提早归还容量的远程作业。禁止同一批工作重复准入。 |
| [Paseo AgentRunner](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/src/index.ts#L549-L623) | 已用此引擎时，把一次 Agent 步骤交给宿主的 start/cancel。登记 run 与 executionId 的映射，对应结果回填 completeAgentStep。沿用[假时钟与内存执行器](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/src/testing.ts#L24-L188)做对照。 | L1 可继续由它管理整张流程图和步骤重试。宿主仍须保证同一 run 串行推进。不能凭接口存在推断会自动核对外部状态。 |
| [Pi Durable](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/test/examples/22-subagent-background.ts#L74-L125) | 已采用 Harness 的项目把其请求、检查点及结果映射成事件。优先直接用它的任务图和重放能力。 | [上游仍标为实验阶段](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/README.md)。不能要求其他平台为此迁移对话和存储。 |
| [Agentbox FairScheduler](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/index.ts#L1-L19) | 已使用的宿主可继续用它放行单进程回调。作为内存模式的公平调度对照。 | [回调生命周期](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/scheduler/scheduler.ts#L22-L88)不等于远程尝试生命周期。无需与当前 Scheduler 同时引入。 |
| [Agent Relay DeliveryRunner](https://github.com/AgentWorkforce/relay/blob/6e41f8d6a2baf756a676d9f0c5faaa13a1d64a3e/packages/sdk/src/delivery/runner.ts#L33-L120) | 已部署 Relay 时由其投递器消费消息，把接收、延后和失败映射成回执。 | 不复制消息正文，不将投递确认等同工作完成，不要求无 Relay 的平台新设服务。 |
| [Agentproto](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/src/orchestration/lineage-tools.ts#L76-L147)、[Rivet](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/sdks/typescript/src/client.ts#L1126-L1205) | 沿用已接入网关、子会话归属和沙箱句柄。复用身份校验和取消能力。 | 若其原生任务与通信已经满足需求，跳过 AgentKernel。 |
| [ACP](https://agentclientprotocol.com/protocol/v1/subagents)、[A2A](https://a2a-protocol.org/latest/topics/life-of-a-task/)、[MCP Tasks](https://modelcontextprotocol.io/extensions/tasks/overview)、[AG-UI](https://docs.ag-ui.com/concepts/events) | 分别映射子会话及可控能力、远端任务、长工具调用和 UI 事件。 | 不从一条展示事件推断控制权，不用上下文 ID 代替任务 ID，不自建第四套消息传输。 |

### 优先复用，避免重复维护

| 已有能力 | 冻结的使用边界 | 反例与验收 |
|---|---|---|
| [本仓 Scheduler](../../../packages/scheduler/scheduler.js#L64-L99) 与 [P48 FairScheduler](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/scheduler/scheduler.ts#L22-L88) | 本地回调沿用现有实现，P48 是公平、队满和超时强对照。已有池只用一个 | 回调仅返回远端句柄时不能释放远端许可。B6 分开测本地和跨进程 |
| [Paseo workflows](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/workflows/README.md#L1-L26) | 已有该引擎时沿用定义、步骤、时钟、执行号及审批接收端。无需另造一门工作流语言 | 使用者仍要提供存储、执行器和关卡。执行成功和业务否决分测，不重复执行重试 |
| [P46 Relay](https://github.com/AgentWorkforce/relay/blob/0e36929037ae563c2dac2817b952903bbeb248e8/packages/sdk/src/delivery/runner.ts#L62-L96) | 现有 Relay 部署保留 inbox 和投递者。注册接收端前核实终点去重 | 目标收到后观察器或 ack 异常仍可能触发重试，不能直接保证外部效果唯一 |
| [P52 LangGraph](https://github.com/langchain-ai/langgraph/blob/5069018864d5f07dd862dce5deceed63de5523da/libs/langgraph/langgraph/types.py#L985-L998)、[P58 Pi Durable](https://github.com/earendil-works/pi/blob/c5896f350e5751bf2a9f95f9b4a4379379635393/packages/durable/README.md#L430-L436) | 复用宿主检查点。固定节点与中断顺序，持久记录问题号、步骤版本和子调用键 | 节点重入可能重做副作用，唤醒后调用位置可能变化。B6 必测改序、撤回和先落库后掉线 |
| [SQLite 示例](../../../examples/sqlite/host.mjs#L27-L99)、各宿主原生事务 | 产品化本机默认驱动。PostgreSQL 只作独立参考接入，复用宿主提供的连接契约。没有原子边界的插件按受管操作核对 | 禁止把用户授权、许可、外发同时复制到两个能自行重试的库。按 F01、F03、F12、F13 分别验收 |

以上只确定复用顺序，没有新增依赖授权。宿主已有驱动时直接用原生服务，若独立消费者仍需可运行模块，必须交付相同能力的成品。跨语言先固定有类型的事件语义和行为样本，JS 与 Python 原生实现分别复核，Go、Rust、Swift 在消费项目说明绑定或客户端依赖。禁止借复用删除任一 M、P 或平台用例。

## 跨平台共用边界

只把在不同平台上必须一致的规则放进核心。它们是跨轮次的工作身份、按问题关联答复、等待与执行名额的联动、交接版本与晚到回报的判定、停止与恢复的冲突处理。纯决策接口以外的存储、网络、认证、模型选择和持久化工作流全部留在适配器或原平台。

下列项目含历史、分区许可和受限源码对照。标为“验收”表示从上游行为提炼用例，不表示本次已运行其测试。引用固定提交不等于已发布版本。直接引入前另核对包清单、最小运行环境、许可证、NOTICE 和第三方文件。MIT 与 Apache-2.0 复用保留适用声明。对额外受限条款只保留允许的公开行为对照。

## 逐项取舍

### 多 Agent 工作台

| 上游证据 | 用途 | 对本设计的影响 |
| --- | --- | --- |
| [T3 Code](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/DelegateLaunches.ts#L644-L733) | 调度 | 以父线程划分轮转组，平台保留账号与配额策略。 |
| [Orca](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/docs/site/content/docs/cli/orchestration.mdx#L30-L66) | 归属 | 区分 Task 与 Dispatch，一项工作重试时换尝试号。 |
| [Paseo](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/README.md) | 复用 | L1 未接管流程可复用原引擎，L2 取其定义与执行能力，通用调度和重试须由包决定。 |
| [Vibe Kanban](https://github.com/BloopAI/vibe-kanban/blob/09576b3e6589abe3ee11d090fc1abd506bc39272/crates/services/src/services/queued_message.rs#L31-L71) | 边界 | 允许宿主声明后续输入会被替换，不能把所有输入假定为追加队列。 |
| [Paradev（原 Superset）](https://github.com/ParadevAI/Paradev/blob/55e028c492034672d81a0832ed259b1b9a3d8036/packages/chats-runner/src/background/background.ts#L103-L168) | 验收 | 在已写通知记录、实际发送前退出，验证能否找回已保存结果。 |
| [OpenChamber](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/packages/web/server/lib/pools/messaging.test.js#L147-L175) | 验收 | 丢确认后按原投递 ID 核对，维持后续消息顺序。 |
| [AutoMaker](https://github.com/AutoMaker-Org/automaker/blob/5888d2e6f3618e06762803687ea7b181c10edcbd/apps/server/src/services/recovery-service.ts#L197-L328) | 调度 | 只有全部必要依赖满足才进入可启动集合。 |
| [Xum（原 Mux）](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/src/node/services/taskService.ts#L20990-L21160) | 验收 | 父任务显式让出轮次后，单个名额仍能驱动孩子。 |
| [Coder Agents（接替 Coder Tasks）](https://github.com/coder/coder/blob/8540a185e362332d2e2d67d71f1573f66cf0eff2/coderd/x/chatd/subagent_operations.go#L71-L568) | 恢复 | 等待超时先复查最终状态，不立即判失败。 |
| [HAPI](https://github.com/tiann/hapi/blob/ce0b83ecdf83dc623d111ae04d244558e7238406/hub/src/sync/sessionReceiptService.test.ts#L1321-L1353) | 验收 | 分别验证调用端、工作进程和服务端重启时的回执。 |
| [KanDev](https://github.com/kdlbs/kandev/blob/ad5269a4908708e4cf6b63c3316eb5a5b3a644c4/docs/public/agent-communication.md#L72-L150) | 恢复 | 超时先按操作编号只读查证，记录过期仍不能推定未发送。 |
| [CodeNomad](https://github.com/NeuralNomadsAI/CodeNomad/blob/b101087e0efbef9e754821c8e85cad3572f1e4da/crates/codenomad-missions/src/store/children.rs#L1-L65) | 归属 | 用父尝试关联子任务，保留版本变更前的责任记录。 |
| [AionUi](https://github.com/Vizo-AI/AionUi/blob/f868eeeb6e499bdd81af2ed9a2ee9441259eb1d9/packages/desktop/src/common/adapter/ipcBridge.ts#L1836-L1854) | 通信 | 团队通知和指定成员的提问用不同地址。 |
| [Emdash Classic](https://github.com/generalaction/emdash/blob/88b3141fbf6d017e37ed981473babd43887f6fd7/packages/core/src/runtimes/workspace-registry/node/create-worktree.ts#L38-L65) | 边界 | 工作区的独占归属与执行名额分开回收。 |
| [Jean](https://github.com/coollabsio/jean/blob/69abaeb54437f40b851ae302c782a8ff85503d22/internal/chat/send.go#L24-L113) | 通信 | 先登记本轮结束，再释放后续输入。 |
| [CodexMonitor](https://github.com/Dimillian/CodexMonitor/blob/dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5/src/utils/threadItems.collab.ts#L10-L65) | 归属 | 从稳定线程编号映射角色，避免拿昵称当身份。 |
| [Happy 与 Happy Agent](https://github.com/slopus/happy-agent/blob/715e91be850f842603a321a3dd57b899aa4dcf4b/docs/agents-and-collaboration.md#L157-L198) | 边界 | 只向已被授权的对端发送，不要求宿主暴露全局会话列表。 |
| [CloudCLI（Claude Code UI）](https://github.com/siteboon/claudecodeui/blob/06a97a38ecf6a05475b2f89e55d67173b057520a/server/modules/providers/services/provider-runtime.service.ts#L120-L129) | 通信 | 没有 steer 能力就保留排队或报告拒绝，不能强制中断。 |

### 终端与编辑器

| 上游证据 | 用途 | 对本设计的影响 |
| --- | --- | --- |
| [cmux](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/docs/agent-messages.md#L17-L43) | 边界 | 终端可读或手动标记已读，均不足以结算任务。 |
| [dmux](https://github.com/standardagents/dmux/issues/81) | 恢复 | 先识别原窗格与会话，恢复路径不得默认新开执行者。 |
| [Agent Deck](https://github.com/asheshgoplani/agent-deck/blob/e6f480d7747589573d48850b3204a3f5efb05345/skills/agent-deck/references/sub-agents.md#L70-L95) | 验收 | 一轮停止不等于任务结束，要求明确完成证据。 |
| [Herdr](https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/distribution/agent-guide.md#L8-L24) | 边界 | 终端断开与后台进程退出分开处理。 |
| [Warp](https://github.com/warpdotdev/warp/blob/37ef90c8f83fcbbce6bb9a5df6ad7889744085c3/app/src/ai/agent/task/helper.rs#L1-L98) | 归属 | 能看见父子关系不表示可以改派原生子会话。 |
| [Zed](https://github.com/zed-industries/zed/blob/a83ce67129ca2ba66addf5f5707cd2aa775f9f5b/crates/agent/src/tools/spawn_agent_tool.rs#L15-L55) | 边界 | 按提供方声明开放取消，不从会话存在推断控制权。 |
| [VS Code（Code - OSS）](https://github.com/microsoft/vscode/blob/ad79150669ec7bdb26575cddb46783b9c3595d87/src/vs/workbench/contrib/chat/common/tools/builtinTools/runSubagentTool.ts#L51-L96) | 调度 | 嵌套派发必须有限，最大深度由宿主在准入前判断。 |
| [Agent Orchestrator（Orchestrator.inc）](https://github.com/OrchestratorInc/agent-orchestrator/blob/ef5c57fd89591c62cdee9da0624120dc57715249/backend/internal/service/chat/queued_revalidate.go#L11-L28) | 恢复 | 延迟投递前复查原提醒是否仍有效。 |
| [Gas Town](https://github.com/gastownhall/gastown/blob/c781c1204077a55db0f0a5413293d518ca69ee43/internal/scheduler/capacity/pipeline.go#L112-L196) | 调度 | 先计算可用容量，再从已就绪任务中选择。 |
| [Claude Squad](https://github.com/smtg-ai/claude-squad/blob/070eb9387cda2be2e64aa1a32ee81be160c457a1/session/instance_test.go#L36-L85) | 边界 | 接回原终端和恢复一项业务工作采用两种不同证据。 |
| [Agent of Empires](https://github.com/agent-of-empires/agent-of-empires/blob/632eae4d11b2d32e5e09a22981819ebc12975e73/src/acp/supervisor/launch.rs#L94-L239) | 调度 | 接管已有执行前先核算实际占用，避免双计。 |
| [NTM（Named Tmux Manager）](https://jeffreyemanuel.com/projects/named-tmux-manager) | 边界 | 只据公开介绍区分终端与协作角色，未把受限源码当依赖。 |

### 编程引擎与插件

| 上游证据 | 用途 | 对本设计的影响 |
| --- | --- | --- |
| [Cline](https://github.com/cline/cline/blob/9989d14323e87ca176c90916100e9437751b9129/sdk/packages/shared/src/team/types.ts#L9-L119) | 归属 | 单独建模负责人、依赖、阻塞与最终结果。 |
| [oh-my-codex（OMX）](https://github.com/Yeachan-Heo/oh-my-codex/blob/aac460253f2772f224e05c5ba0b6f97f63b5d3c9/src/team/state/tasks.ts#L24-L110) | 恢复 | 任务认领检查版本与租约，迟到的旧持有者不得覆盖新尝试。 |
| [oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent/blob/5c5c634382340f3d389876822e0a7d762cdc0ef6/packages/omo-opencode/src/tools/delegate-task/AGENTS.md) | 边界 | 区分同步调用、后台派发和接续已有会话。仅作受限源码对照。 |
| [Codex CLI](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/tests/suite/agent_mailbox.rs#L310-L515) | 验收 | 接收线程被移出内存后重新唤醒，验证消息次序。 |
| [OpenCode](https://github.com/anomalyco/opencode/blob/b3f7f1684bdbf8eb208a9ca1099277e8aaa7855e/packages/core/src/session/execution/subagent-report.ts#L149-L203) | 恢复 | 报告没有成功交付时保留发件箱记录。 |
| [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/packages/core/src/agents/remote-session-invocation.ts#L38-L66) | 边界 | 远端任务存句柄，能力不足时返回待核对。 |
| [goose](https://github.com/aaif-goose/goose/blob/250d77def390b48065d22aa8841e1404361b69d8/crates/goose/src/agents/state_machine/ops_subagent.rs#L105-L152) | 归属 | 续发消息也要校验原父会话是否有权限。 |
| [OpenHands Software Agent SDK](https://github.com/OpenHands/software-agent-sdk/blob/de083aaac0ffa744f25bca5ff09adcd10b892a57/openhands-tools/openhands/tools/task/manager.py#L101-L230) | 验收 | 冷重启后只有原任务编号时，先确认能否恢复任务索引。 |
| [Pi 与 pi-durable](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/test/examples/22-subagent-background.ts#L74-L125) | 复用 | 已有 Pi Harness 保留检查点与后台报告，作为重启恢复对照。 |
| [Pi Messenger](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/store.ts#L951-L1069) | 验收 | 区分解析失败、临时断线与对端确已消费。 |
| [oh-my-claudecode（OMC）](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/64b4d84ff4f62b68307b01fa052d7dee4002e7d5/src/team/recovery-saga.ts#L88-L212) | 恢复 | 替代执行者接续工作前先核对归属与检查点。 |

### 任务与组织管理

| 上游证据 | 用途 | 对本设计的影响 |
| --- | --- | --- |
| [Multica](https://github.com/multica-ai/multica/blob/4add81837cf815598d06b0a1359f083b91b6edac/server/internal/handler/issue_wakeup_join_test.go#L818-L853) | 验收 | 多事件合并遇重试时不能重放已处理通知。仅作受限源码对照。 |
| [Gas City](https://github.com/gastownhall/gascity/blob/855bfe3943f192a978ced80163142fbc3f5c0012/cmd/gc/reconcile_wake.go#L13-L57) | 调度 | 来自多种入口的唤醒可归并为同一次就绪检查。 |
| [Symphony](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/SPEC.md#L694-L731) | 复用 | 外部已有权威工单时，优先从工单和工作区核对恢复。 |
| [Paperclip](https://github.com/paperclipai/paperclip/blob/0d51af8c72101547c2bb604f9a08ffe653de556d/server/src/__tests__/recovery-stale-issue-lock-sweep.test.ts#L160-L448) | 恢复 | 认领到期但实际执行仍活跃时保留资源占用。 |
| [OpenClaw](https://github.com/openclaw/openclaw/blob/e384f691954cb9f48f1741cbfbb2ed0e09e8d059/src/agents/child-admission.ts#L41-L107) | 调度 | 先预留子任务名额再启动，失败时按原许可归还。 |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent/blob/b0f071ddd9998a78116cf9cadaceb3826ee70388/apps/docs/content/en/user-guide/features/kanban-multi-gateway.md#L7-L30) | 调度 | 同一共享域只有一个有效派发决定。 |

### 通信与运行库

| 上游证据 | 用途 | 对本设计的影响 |
| --- | --- | --- |
| [Agent Relay SDK](https://github.com/AgentWorkforce/relay/blob/6e41f8d6a2baf756a676d9f0c5faaa13a1d64a3e/packages/sdk/src/delivery/runner.ts#L33-L120) | 复用 | 由宿主投递器报告接收、延后或失败，保留其原有投递机制。 |
| [Agentproto Runtime](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/src/__tests__/child-message-turns.test.ts#L121-L386) | 验收 | 子任务回报独立于人工输入，不能误答用户审批。 |
| [Agentbox（rlaope）](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/index.ts#L1-L19) | 复用 | 纯回调的公平调度直接对比现成类，避免重复入队。 |
| [MCP Agent Mail（Rust）](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L78-L90) | 边界 | 文件预约不等于操作系统强制锁。仅作受限许可对照。 |
| [Rivet Sandbox Agent](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/sdks/typescript/src/client.ts#L1126-L1205) | 复用 | 已有沙箱会话标识和映射继续由执行端维护。 |
| [Crew（dichovsky）](https://github.com/dichovsky/crew/blob/f329dae74788917034e0dce5a70dc29a605aa8a6/src/store/tasks.ts#L1-L8) | 恢复 | 任务状态、对应事件和通知意图同一次提交。 |

### 编排框架

| 上游证据 | 用途 | 对本设计的影响 |
| --- | --- | --- |
| [AgentScope](https://github.com/agentscope-ai/agentscope/blob/818e574b50e29e6336da88c00e70a3e049cb0e19/tests/pipeline_team_test.py#L1209-L1384) | 通信 | 同一成员收到多项工作时串行排入，不能串答。 |
| [LangGraph](https://docs.langchain.com/oss/python/langgraph/checkpointers) | 复用 | 已有图执行器负责检查点和分支重放，内核不重做图。 |
| [Microsoft Agent Framework](https://github.com/microsoft/agent-framework/blob/96af0327d8ab2fbf4597ccd8271c397b44cbf536/python/packages/core/agent_framework/_workflows/_workflow_context.py#L319-L421) | 通信 | 按请求标识匹配外部输入，区分不同消息来源。 |
| [CrewAI](https://docs.crewai.com/v1.15.56/en/concepts/processes) | 边界 | 角色和任务分配策略由产品决定，内核不增加管理模型。 |
| [OpenAI Agents SDK Python](https://openai.github.io/openai-agents-python/multi_agent/) | 归属 | 调用一次专家与交出后续对话的控制权是两种动作。 |
| [Google ADK Python](https://github.com/google/adk-python/blob/d8d8dd31d071a3ca0735599c9a08e3264e6ba0fd/src/google/adk/workflow/_workflow.py#L168-L193) | 调度 | 静态工作流并发限制不能自动覆盖所有动态派发。 |
| [Mastra](https://mastra.ai/docs/workflows/suspend-and-resume) | 复用 | 已有工作流沿用自身挂起与恢复规则。 |
| [Deep Agents（LangChain）](https://github.com/langchain-ai/deepagents/blob/e01fa8682445afd1c7a383612f45fb20a25c6f33/libs/deepagents/deepagents/middleware/async_subagents.py#L1775-L1795) | 验收 | 明确替代关系，忽略被取代运行的完成通知。 |
| [MetaGPT](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/metagpt/roles/role.py#L399-L421) | 通信 | 按收件范围过滤订阅，避免将所有活动广播给所有成员。 |
| [Microsoft AutoGen（历史对照）](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-core/src/autogen_core/_single_threaded_agent_runtime.py#L557-L625) | 边界 | 接收顺序与处理完成顺序不同。仅作为归档设计参考。 |
