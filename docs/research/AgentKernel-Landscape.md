# AgentKernel 与多 Agent 开发平台

**调度、通信和交接的开源项目调研｜2026 年 12 月 29 日 UTC**

[打开可搜索的项目手册](AgentKernel-Atlas.html) · [逐项资料与源码链接](AgentKernel-Projects.md) · [原始结构化对照表](AgentKernel-Projects.json) · [原有 12 个验收场景](AgentKernel-Scenarios.json)

## 先做哪一件事

我建议保留**给已有平台嵌入多 Agent 调度与通信**的定位。第一版优先服务已经能启动多个会话、正准备加自动委派的小型工作台和插件作者。大型平台是严格的对照组，也可能只引入一个决策模块。产品需要先证明，宿主不用换数据库、执行器和权限系统，就能少维护一套判断任务何时结束、该通知谁、如何恢复的逻辑。

**最值得展示的场景**是让同一个 Agent 接两项工作。第一项追问需求，第二项先完成。用户在中间插话，协调者又换人，服务在写入结果后重启。恢复后各方能分别查到两件工作的状态，旧协调者不能再派发，已交付的结果不会反复唤醒，没证据的结果也不会消失。调度器在等待期间应把已经释放的执行名额交给其他就绪工作。

这比演示启动五个 Agent 更能检验包的价值。启动、群发、任务板、优先队列和基础回执都已经有多种开源实现。下面的反例也意味着，**已有证据足以支持做一项跨平台验证，尚不足以支持全面重写或宣称市场空白。**

## 研究口径

本次按与目标的关系选样，覆盖工作台、终端和编辑器、编程引擎及插件、任务管理、直接可用的通信包与通用编排框架。通过[工作台目录](https://github.com/ahmadyan/awesome-agentic-ides)和[编排项目索引](https://github.com/Agent-Analytics/awesome-multi-agent-orchestrators)等发现候选，再核对官方仓库、设计文档、实现、测试或用户反馈。没有把多个名称、旧归属与当前仓库重复计数，也没有把协议当作产品。没有按 GitHub 星数做排行榜。

每个条目都记录调度方式、消息语义、恢复证据、适合借鉴的做法、引入障碍和来源。下文只比较查到的路径。源码可能领先于已发布版本，测试代码说明维护者希望保护何种行为，本次没有执行上游测试。Issue 说明有人报告过，不能直接证明当前版本仍有问题。未核实的能力保留未知。这里没有任何厂商采用 AgentKernel 的承诺。

手册共 **63 个项目、6 类、341 个去重来源链接**，其中 317 个链接定位到 GitHub 具体提交的文件。一个项目可以有多个形态，只归入最相关的一类。源码链接数包含许可证、文档和测试文件，不代表检查了同等数量的独立实现。

| 研究组 | 数量 | 收录对象 |
| --- | ---: | --- |
| 多 Agent 工作台 | 18 | T3 Code、Orca、Paseo、Vibe Kanban、Paradev、OpenChamber、AutoMaker、Xum、Coder Agents、HAPI、KanDev、CodeNomad、AionUi、Emdash Classic、Jean、CodexMonitor、Happy 与 Happy Agent、CloudCLI |
| 终端与编辑器 | 12 | cmux、dmux、Agent Deck、Herdr、Warp、Zed、VS Code、Agent Orchestrator、Gas Town、Claude Squad、Agent of Empires、NTM |
| 编程引擎与插件 | 11 | Cline、oh-my-codex、oh-my-openagent、Codex CLI、OpenCode、Gemini CLI、goose、OpenHands Software Agent SDK、Pi 与 pi-durable、Pi Messenger、oh-my-claudecode |
| 任务与组织管理 | 6 | Multica、Gas City、Symphony、Paperclip、OpenClaw、Hermes Agent |
| 通信与运行库 | 6 | Agent Relay SDK、Agentproto Runtime、Agentbox、MCP Agent Mail、Rivet Sandbox Agent、Crew |
| 编排框架 | 10 | AgentScope、LangGraph、Microsoft Agent Framework、CrewAI、OpenAI Agents SDK Python、Google ADK Python、Mastra、Deep Agents、MetaGPT、Microsoft AutoGen |

## 一、必须优先对照的实现

| 对照对象 | 已经做到什么 | AgentKernel 必须证明什么 |
| --- | --- | --- |
| [OpenChamber Squad](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/packages/web/server/lib/pools/DOCUMENTATION.md#L313-L348) | 活跃接收者收到追加指令，排队者在开始时带入消息，空闲工作者可获独立只读回复任务。[丢失确认的测试](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/packages/web/server/lib/pools/messaging.test.js#L147-L175)会复用同一投递 ID。 | 已有调度与通信相结合的实现。能否脱离特定工作台，把这套行为用在多个宿主已有的会话上？ |
| [Xum，原 Mux](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/src/node/services/taskService.ts#L20990-L21160) | 并发上限为一时避免父任务占住子任务的名额。[逐次尝试的结算](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/src/node/services/subagentAttemptSettlements.ts#L9-L35)会区分结果报告和终止回执。 | 在单槽递归委派、取消和迟到结果同时发生时，自身规则是否仍一致？ |
| [KanDev](https://github.com/kdlbs/kandev/blob/ad5269a4908708e4cf6b63c3316eb5a5b3a644c4/docs/public/agent-communication.md#L72-L150) | 在发送超时后，可以按操作编号只查询、不重发。已经入队与对方作答是不同证据。 | 能不能把消息操作连接到任务负责人、具体尝试和最终结果，并处理原操作记录过期？ |
| [HAPI](https://github.com/tiann/hapi/blob/ce0b83ecdf83dc623d111ae04d244558e7238406/docs/guide/peer-sessions.md#L36-L93) | 本地等待和 Hub 等待分开。后者有[跨重启投递测试](https://github.com/tiann/hapi/blob/ce0b83ecdf83dc623d111ae04d244558e7238406/hub/src/sync/sessionReceiptService.test.ts#L1321-L1353)。[外部客户端](https://github.com/tiann/hapi/issues/3191)仍有人请求按本地消息编号读结果。 | 能否利用宿主原有记录，为外部调用方提供受权限限制的结果查询，避免另起消息服务？ |
| [Agentproto Runtime](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/src/__tests__/child-message-turns.test.ts#L121-L386) | 忙碌时将回报留到轮末，连续回报可合并，人的输入保持独立。[已有子会话接管](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/src/orchestration/lineage-tools.ts#L76-L147)。 | 能否只采用决策逻辑，省去迁移会话注册和网关的负担？ |
| [Pi Durable 的后台委派示例](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/test/examples/22-subagent-background.ts#L74-L125) | 稳定请求编号、等待结果、事务记录、重启去重和父会话后续输入都已有示例。排队中的回报仍可被 Esc 丢弃。[README 标明实验阶段](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/README.md)。 | 能否尊重用户停止且保留可查询结果？如果采用其运行时就能满足宿主，应优先考虑直接复用。 |
| [Agent Relay SDK](https://github.com/AgentWorkforce/relay/blob/6e41f8d6a2baf756a676d9f0c5faaa13a1d64a3e/packages/sdk/src/delivery/runner.ts#L33-L120) | 接入宿主的收件处理器，已有投递回执、延后与失败策略。 | 对比“Relay 加一小段任务表”，少写了哪些代码、少维护哪些服务？ |
| [Agentbox FairScheduler](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/index.ts#L1-L19) | 已能独立引入按用户分组的并发调度类。 | 只要公平队列的项目直接用现成包即可。要在等待、接管与结果投递互相影响时体现价值。 |
| [Cline Teams](https://github.com/cline/cline/blob/9989d14323e87ca176c90916100e9437751b9129/docs/cli/agent-teams.mdx#L6-L39) | 在支持的入口里已有任务板、邮箱、任务日志和会话恢复。 | 已经拥有团队运行时的宿主为什么还要引入新包？不能只增加相同概念的第二套 API。 |

## 二、产品差异来自同一个动作在不同宿主中的含义

**发送。** [cmux](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/docs/agent-messages.md#L17-L43) 等终端工具涉及客户端钩子和唤醒时机。[Paseo](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/server/src/server/agent/agent-messages/delivery.ts#L1658-L1679) 在提供方接收后移除相应排队项。[KanDev](https://github.com/kdlbs/kandev/blob/ad5269a4908708e4cf6b63c3316eb5a5b3a644c4/docs/public/agent-communication.md#L72-L150) 能查一笔发送是否已提交。三种证据都不能自动证明下一步的业务结果。状态应能分别表达“请求已经保存”“执行端已接受”“工作者答复了这个问题”“任务结果已经交付”。

**完成。** [Agent Deck](https://github.com/asheshgoplani/agent-deck/blob/e6f480d7747589573d48850b3204a3f5efb05345/skills/agent-deck/references/sub-agents.md#L70-L95) 区分一轮停止与工作完成。[Orca](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/docs/site/content/docs/cli/orchestration.mdx#L215-L227) 区分任务结算、会话休眠、进程退出。[Crew](https://github.com/dichovsky/crew/blob/f329dae74788917034e0dce5a70dc29a605aa8a6/src/store/tasks.ts#L395-L618) 还在提交之后安排审批。验证“完成”前，必须先明确产品关心的是模型轮次、被交办的工作，还是经人确认的交付。

**重启。** [OpenCode](https://github.com/anomalyco/opencode/blob/b3f7f1684bdbf8eb208a9ca1099277e8aaa7855e/packages/core/src/session/subagent-job.ts#L77-L126) 有持原通知 ID 重新接续的路径，[Codex](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/tests/suite/agent_mailbox.rs#L310-L515) 有邮箱顺序和名额测试，[Paperclip](https://github.com/paperclipai/paperclip/blob/0d51af8c72101547c2bb604f9a08ffe653de556d/server/src/__tests__/recovery-stale-issue-lock-sweep.test.ts#L160-L448) 有过期占用与待处理消息测试。任务到期、进程不可达和任务未执行要分开。自动重试还应检查原执行端是否可能继续工作。

**交接。** [Jean](https://github.com/coollabsio/jean/blob/69abaeb54437f40b851ae302c782a8ff85503d22/internal/chat/handoff.go#L14-L96) 会把历史信息送到另一个后端，[Agentproto](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/src/orchestration/lineage-tools.ts#L76-L147) 有明确的接管校验。[Paseo 用户](https://github.com/getpaseo/paseo/issues/12854)曾反馈接管主任务后看不到原子任务。交接至少要说明未决问题、子任务结果的接收者和旧负责人的授权何时失效。上下文摘要只是其中一部分。

## 三、哪些问题有采用信号

下表的“信号”指开发者报告、补丁或具体实现。没有把未合并代码当成现版功能，也没有把开发者要求平台修复视为他们愿意引入外部库。

| 反馈或代码证据 | 最小可复现实例 | 对独立包的反证 |
| --- | --- | --- |
| [HAPI #3191](https://github.com/tiann/hapi/issues/3191) 和 [#2734](https://github.com/tiann/hapi/issues/2734) | 外部服务发出问题，工作者在自己窗口回答，发起侧没有可靠办法按原请求查询结果。 | HAPI 自身已有 Hub 回执，或许只需补一个查询入口。 |
| [Orca 用户的补充说明](https://github.com/stablyai/orca/issues/76712#issuecomment-7986947961) | 向同一会话连续提两个问题。有人插话后再取第一项答复，不能取到最新一条或被拒请求前的旧回答。 | [#76726](https://github.com/stablyai/orca/pull/76726) 已在尝试直接关联宿主日志。若无宿主暴露的证据，额外存一个请求编号也无济于事。 |
| [Paseo 用户自行保留请求编号并另等确认](https://github.com/getpaseo/paseo/issues/11909#issuecomment-7496506605) | 忙碌时追加指令被拒绝，原工作继续，已经排队的消息仍可查。 | [#15337](https://github.com/getpaseo/paseo/pull/15337) 表明一种消息合并故障可以直接在队列分组逻辑中修复。 |
| [T3 Code #65341](https://github.com/pingdotgg/t3code/issues/65341) 和 [#64627](https://github.com/pingdotgg/t3code/issues/64627) | 第一次准备工作区失败，第二次成功却漏发结果。反方向则是等待重试时，重启误把旧任务当成新结果再唤醒。 | 一条统一的“出错就重发”规则会加重另一类问题。应与 [#65507](https://github.com/pingdotgg/t3code/pull/65507) 和 [#64650](https://github.com/pingdotgg/t3code/pull/64650) 的具体修复比较。 |
| [Agent Orchestrator 的忙碌会话未取信报告](https://github.com/OrchestratorInc/agent-orchestrator/issues/11461) | 长运行的工作者跨过多轮仍未读取排队信息。 | 症结可能是 Agent 客户端缺少读取时机，宿主无法通过重复入队强制对方理解。 |
| [Paradev 的任务结束处理](https://github.com/ParadevAI/Paradev/blob/55e028c492034672d81a0832ed259b1b9a3d8036/packages/chats-runner/src/background/background.ts#L103-L168) | 在保存“已通知”之后、调用发送之前退出。判断结果能否从其他记录找回，重启是否会遗漏通知。 | 这是静态阅读发现的故障假设。还需检查其他恢复路径和宿主对通知的预期，不能宣称已发现线上错误。 |

## 四、先复用什么

### 优先使用已有组件或协议

- **运行编程 Agent。** [ACP](https://agentclientprotocol.com/protocol/v1/subagents) 描述客户端如何观察子会话，另有[会话消息事件](https://agentclientprotocol.com/protocol/v1/prompt-turn)。暴露子会话是可选行为，控制权须按能力判断。若产品需要统一异构执行接口，先比较 [Rivet 的执行接口](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/README.md#L7-L40)。
- **跨服务交接。** [A2A](https://a2a-protocol.org/latest/topics/life-of-a-task/) 已区分消息、状态任务和上下文。可以映射外部任务、等待输入、完成与失败。不同任务能共享上下文，不能只拿上下文 ID 表示一次尝试。
- **长时间工具。** [MCP Tasks](https://modelcontextprotocol.io/extensions/tasks/overview) 提供异步操作句柄与查询。记录工具任务和上层委派的对应关系。一个工具返回成功不能自动将整项工作置为成功。
- **界面事件。** [AG-UI](https://docs.ag-ui.com/concepts/events) 用于展示运行、消息和交互事件。可订阅的界面事件不自动构成可恢复的任务账本。
- **固定工作流。** [Paseo workflows](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/README.md) 已有存储、执行器和时钟等宿主接口。[LangGraph](https://docs.langchain.com/oss/python/langgraph/checkpointers) 有检查点和部分写入，[Microsoft Agent Framework](https://learn.microsoft.com/en-us/agent-framework/workflows/checkpoints) 有工作流检查点。新项目可先验证这些组件，已有平台继续用自己的存储。

### 先复用行为和测试，再决定是否依赖代码

| 借鉴对象 | 抽出什么 | 在第二个宿主上怎样验证 |
| --- | --- | --- |
| [OpenChamber](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/packages/web/server/lib/pools/messaging.test.js#L147-L175)、[HAPI](https://github.com/tiann/hapi/blob/ce0b83ecdf83dc623d111ae04d244558e7238406/hub/src/sync/sessionReceiptService.test.ts#L1321-L1353) | 消息重放、相同投递编号、父会话唤醒 | 接收端成功后丢失确认，再重启发送侧。工作结果可核对，不能因为重连多创建一项任务。 |
| [Xum](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/src/node/services/taskService.ts#L20990-L21160)、[T3 Code](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/DelegateLaunches.ts#L644-L733) | 父任务等待时释放启动名额、保留真实资源占用 | 只有一个名额，父任务创建子任务后让出轮次。子任务能开工，未释放的独占工作区仍不能被抢占。 |
| [Agentproto](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/src/__tests__/child-message-turns.test.ts#L121-L386)、[Codex](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/tests/suite/agent_mailbox.rs#L310-L515) | 回报合并、用户输入单独处理、消息顺序 | 两份工作者结果中插入用户审批问题。合并结果不能代用户批准，也不能吞掉问题。 |
| [OpenCode](https://github.com/anomalyco/opencode/blob/b3f7f1684bdbf8eb208a9ca1099277e8aaa7855e/packages/core/src/session/execution/subagent-report.ts#L149-L203)、[Deep Agents](https://github.com/langchain-ai/deepagents/blob/e01fa8682445afd1c7a383612f45fb20a25c6f33/libs/deepagents/deepagents/middleware/async_subagents.py#L1775-L1795) | 区分任务与最近一次执行，保留待确认结果 | 重试或追加工作后，旧运行晚返回，不得让仍在执行的新任务提前结束。 |
| [Crew](https://github.com/dichovsky/crew/blob/f329dae74788917034e0dce5a70dc29a605aa8a6/tests/store/tasks.test.ts#L250-L384)、[OMX](https://github.com/Yeachan-Heo/oh-my-codex/blob/aac460253f2772f224e05c5ba0b6f97f63b5d3c9/src/team/state/tasks.ts#L24-L110) | 谁可以提交、过期后谁可以接手 | 任务转给新工作者后，旧工作者的回报只能成为历史记录，不能结束新工作。 |
| [Pi Durable](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/test/examples/22-subagent-background.ts#L74-L125)、[Paradev](https://github.com/ParadevAI/Paradev/blob/55e028c492034672d81a0832ed259b1b9a3d8036/packages/chats-runner/src/background/background.ts#L103-L168) | 分离工作结果与通知 | 保存结果后用户主动停止，通知可以被抑制，但用户仍应能按任务查询已经持久保存的结果。 |

### 许可和维护状态

- 本次保留官方源链接，不复制上游实现。MIT、Apache-2.0 等要按具体文件与依赖检查许可和归属。具体复用前仍应核对 [MIT 条文](https://opensource.org/license/mit)和 [Apache-2.0 条文](https://www.apache.org/licenses/LICENSE-2.0)。
- 混合许可、GNU 系列和额外限制分别标注，不能把“能在 GitHub 阅读”解释为可任意并入同一个 SDK。Multica、oh-my-openagent、NTM 和 MCP Agent Mail Rust 在此作为受限源码或公开行为对照，不计作标准宽松许可库。cmux、Warp、Zed 等要看子目录。
- Superset 的原仓库入口已指向 [Paradev](https://github.com/superset-sh/superset)，Mux 现为 [Xum](https://github.com/coder/xum)。[Coder Tasks 已迁移到 Coder Agents](https://coder.com/docs/coder-agents/tasks-to-chats-migration)。[Vibe Kanban](https://www.vibekanban.com/blog/shutdown) 的原团队与社区维护要区分。[AutoMaker](https://github.com/AutoMaker-Org/automaker/blob/5888d2e6f3618e06762803687ea7b181c10edcbd/LICENSE#L1-L20) 和 [AutoGen](https://github.com/microsoft/autogen) 留作历史参考。
- [Roo Code](https://github.com/RooCodeInc/Roo-Code) 与 [Crystal](https://github.com/stravu/crystal) 的原仓已给出停止或替换说明，没有计入 63 项。Claude Code 本体没有作为开源实现纳入，分析的是可以核对的开源客户端、适配器与扩展。

## 五、AgentKernel 的取舍

### 保留的产品承诺

**让已有 Agent 平台可以把一项工作交给另一个会话，期间能继续提问、让出执行名额、接管未完成的工作，并且在重试或重启后找到正确结果。** 现有 [AgentKernel Scheduler](https://github.com/xxwtiancai/AgentKernel/blob/5ace2190664d57f5599cbd00b0f07e800680510d/sdk/README.zh-CN.md#L57-L67) 可以继续承担本地回调容量控制。它按回调结束归还容量，当回调只拿到一个远端句柄时，不能用它判断远端工作已结束。

一个典型的工作台中，两个不同的人可以向同一个审查 Agent 发起两项请求。即使第二项先完成，第一项后来又换了负责人，两条结果也都应有可查询的去向。新包要负责判断“谁有资格执行下一步、该唤醒谁、还在等什么”。实际启动、发送、持久化与权限校验继续由宿主完成。

| 开发者 | 安装后最希望省掉的工作 | 不愿意引入的代价 |
| --- | --- | --- |
| 单机脚本和插件作者 | 不必自己实现等待表、超时、迟到答复、取消传播及单槽互锁处理 | 为两个已有 Agent 再运行一套常驻服务或迁移工作区 |
| 已有 TypeScript 工作台 | 多入口共用一套任务结果关联和冲突规则，能先只读比较再逐步切换 | 双写消息库、重建会话身份、改变原有用户停止与审批语义 |
| Go、Rust、Swift 平台 | 可直接使用跨语言验收场景，识别实现遗漏，保留现有本地运行时 | 为一套策略引入 Node 进程、跨进程通信和第二套分发体系 |

### 适合第一版的三个边界

1. **调度。** 输入获准执行的任务、依赖、账号与工作区占用、已释放的名额。输出可派发项和每项继续等待的原因。先用轮转和确定性规则，再看真实等待和饥饿数据是否需要复杂算法。
2. **交流。** 区分普通通知、需要回答的问题和必须交付结果的任务。消息可以排队，但已接收、已回答与任务已完成分别记账。一条会话可关联多份委派，不能拿最后一条聊天当所有请求的答复。
3. **恢复。** 分开记录工作编号、尝试编号、消息编号和负责人版本。将新状态与待执行动作写进宿主的一次事务。能确认接收才推进，证据不足则给出处置建议。下游若没有稳定请求编号与查询能力，外部写操作不能保证只发生一次。

暂缓自建 IDE、第二套 Agent 会话协议、跨机器服务器、新工作流语言和泛化的文件系统。首版先验证 TypeScript 宿主是否愿意保留依赖。其他语言先共享场景和预期结果，等出现具体接入需求再决定实现方式。

### 两个试点与三个对照

| 选择 | 建议做的第一项验证 | 为什么选它 |
| --- | --- | --- |
| [Pi Messenger](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/store.ts#L951-L1069) 小型扩展 | 解析暂时失败、接收端临时离线和进程退出分别处理。保留可查记录，避免无限重投。与手写失败目录加重试比较。 | 边界小，最容易看清新依赖是否比几行本地处理更省事。它是独立扩展，不能把行为归给 Pi 本身。 |
| [Paseo 插件接口](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/plugin/src/server/agent-tools.ts#L6-L36) 平台试点 | 同一接收者领两项任务，插入一条人为消息，交接并重连。只接管通过插件明确派发的工作。 | 宿主已有真实的会话、工具和权限边界，不必先重写平台。 |
| [OpenChamber](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/packages/web/server/lib/pools/messaging.test.js#L147-L175)、[Xum](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/src/node/services/taskService.settlementReceipts.test.ts#L587-L625)、[Pi Durable](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/test/examples/22-subagent-background.ts#L74-L125) 强对照 | 用同一组输入比较重投、丢回执、父子互锁和用户主动停止。 | 它们已经处理了最容易被误称为创新的部分。若原生能力已足够，优先复用或向上游提供几个回归测试。 |

### 继续与停止的判断标准

在[原有 12 个案例](AgentKernel-Scenarios.json)之外增加四个反例。每个都要让开发者能复查发生了什么。

| 新场景 | 验收条件 |
| --- | --- |
| 消息编号过了保留期 | 查不到时返回没有足够证据。禁止自动当作未执行重新派发。 |
| 同一工作者同时接两份工作，用户又插入审批 | 答复各归原请求，子任务的普通消息不能替代用户审批。 |
| 已保存结果，通知前进程退出，之后用户明确点击停止 | 用户停止策略生效，不擅自启动新轮次。仍可查到已保存的工作结果。 |
| 有一个执行位，父任务委派后又等待子任务 | 父任务确实交还轮次后子任务能继续。仍占用的独占工作区不提前释放。 |

对照组包括宿主原生能力加最小补丁、直接引入现成库、AgentKernel 三种方案。记录任务完成率、错误归属、重复派发、丢失结果、待核对比例、最长等待及需要维护的适配代码和外部服务数。使用相同的事件序列和接收证据，不靠全面拒绝派发或把所有结果报成未知获得好看的数据。

建议把第一项成功定义为**两个不同宿主复用相同的决策逻辑，能删除原来的重复状态判断，并在第二次接入或升级时继续使用**。若每个宿主都要维持一套特例，或原生补丁同样可靠且更简单，优先留下测试集和上游改进。后续无需为了维持“大平台”定位而扩大实现范围。

---

**本次范围**　本次完成源码与文档调研、项目比较和验收设计。未运行第三方 Agent，未把任何适配器接到真实平台，也未对外提交或联系维护者。文中试点和验收均为建议。所有示例均可先在隔离 CI 中验证。
