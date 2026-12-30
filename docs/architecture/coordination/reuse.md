# 复用决策 · 63 个项目怎样影响 AgentKernel

[架构首页](README.md) · [状态规则](semantics.md) · [接入指南](integration.md)

采用顺序是宿主已有能力、可选库或标准接口、原有仓库实现、最后才是新增逻辑。下表列出工程决策，后面的逐项记录给出一手来源。**复用可以是继续调用宿主已有能力、适配公开接口、复用测试行为。** 这里没有引入新依赖、移植第三方实现或验证 npm 发行物。

## 能直接复用的部分

| 现有能力 | 接入决策 | 保留条件 |
| --- | --- | --- |
| [现有 Scheduler](https://github.com/xxwtiancai/AgentKernel/blob/5ace2190664d57f5599cbd00b0f07e800680510d/sdk/javascript/scheduler.js#L42-L99) | 保留根入口和工具执行路径。内存驱动可从现有源码提取不依赖 Promise 的分组选择规则，并在原测试上做回归。 | 先锁定原先的轮转、权重、取消和嵌套语义。纯函数不能包裹会在 finally 中提早归还容量的远程作业。禁止同一批工作重复准入。 |
| [Paseo AgentRunner](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/src/index.ts#L549-L623) | 已用此引擎时，把一次 Agent 步骤交给宿主的 start/cancel。登记 run 与 executionId 的映射，对应结果回填 completeAgentStep。沿用[假时钟与内存执行器](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/src/testing.ts#L24-L188)做对照。 | 继续由它管理整张流程图和步骤重试。宿主仍须保证同一 run 串行推进。不能凭接口存在推断会自动核对外部状态。 |
| [Pi Durable](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/test/examples/22-subagent-background.ts#L74-L125) | 已采用 Harness 的项目把其请求、检查点及结果映射成事件。优先直接用它的任务图和重放能力。 | [上游仍标为实验阶段](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/README.md)。不能要求其他平台为此迁移对话和存储。 |
| [Agentbox FairScheduler](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/index.ts#L1-L19) | 已使用的宿主可继续用它放行单进程回调。作为内存模式的公平调度对照。 | [回调生命周期](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/scheduler/scheduler.ts#L22-L88)不等于远程尝试生命周期。无需与当前 Scheduler 同时引入。 |
| [Agent Relay DeliveryRunner](https://github.com/AgentWorkforce/relay/blob/6e41f8d6a2baf756a676d9f0c5faaa13a1d64a3e/packages/sdk/src/delivery/runner.ts#L33-L120) | 已部署 Relay 时由其投递器消费消息，把接收、延后和失败映射成回执。 | 不复制消息正文，不将投递确认等同工作完成，不要求无 Relay 的平台新设服务。 |
| [Agentproto](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/src/orchestration/lineage-tools.ts#L76-L147)、[Rivet](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/sdks/typescript/src/client.ts#L1126-L1205) | 沿用已接入网关、子会话归属和沙箱句柄。复用身份校验和取消能力。 | 若其原生任务与通信已经满足需求，跳过 AgentKernel。 |
| [ACP](https://agentclientprotocol.com/protocol/v1/subagents)、[A2A](https://a2a-protocol.org/latest/topics/life-of-a-task/)、[MCP Tasks](https://modelcontextprotocol.io/extensions/tasks/overview)、[AG-UI](https://docs.ag-ui.com/concepts/events) | 分别映射子会话及可控能力、远端任务、长工具调用和 UI 事件。 | 不从一条展示事件推断控制权，不用上下文 ID 代替任务 ID，不自建第四套消息传输。 |

## 自研边界

只把在不同平台上必须一致的规则放进核心。它们是跨轮次的工作身份、按问题关联答复、等待与执行名额的联动、交接版本与晚到回报的判定、停止与恢复的冲突处理。纯决策接口以外的存储、网络、认证、模型选择和持久化工作流全部留在适配器或原平台。

下列项目含历史、分区许可和受限源码对照。标为“验收”表示从上游行为提炼用例，不表示本次已运行其测试。引用固定提交不等于已发布版本。直接引入前另核对包清单、最小运行环境、许可证、NOTICE 和第三方文件。MIT 与 Apache-2.0 复用保留适用声明。对额外受限条款只保留允许的公开行为对照。

## 逐项取舍

### 多 Agent 工作台

| 上游证据 | 用途 | 对本设计的影响 |
| --- | --- | --- |
| [T3 Code](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/DelegateLaunches.ts#L644-L733) | 调度 | 以父线程划分轮转组，平台保留账号与配额策略。 |
| [Orca](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/docs/site/content/docs/cli/orchestration.mdx#L30-L66) | 归属 | 区分 Task 与 Dispatch，一项工作重试时换尝试号。 |
| [Paseo](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/README.md) | 复用 | 固定工作流复用宿主引擎，只有 Agent 步骤进入协作层。 |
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
