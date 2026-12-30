# AgentKernel v2 研究来源、复用与回归清单

[总计划与里程碑](prd-agentkernel-v2.md) · [能力与平台验收](agentkernel-v2-capabilities.md) · [63 项来源与复用](agentkernel-v2-projects.md) · [验证与发布门槛](test-spec-agentkernel-v2.md)

本表把上次调研中的 63 项分别落到模块和验收。共 342 条引用记录，其中 341 个不同链接，含许可、历史版本、文档、测试与问题讨论。这些引用只作设计输入。功能数量由逐项清点确定，验证结果以对应的运行记录为准。P01–P03 的补充版本与 36 条平台专项用例见[能力表](agentkernel-v2-capabilities.md#hosts)。本表保留原调研时的快照，以免后续版本差异覆盖当时的判断。

## 如何使用

- 每条 P 记录有一个必须保留的跨项目回归案例。还需把该项的调度、通信、恢复观察分别拆成可独立通过的功能，映射到 M 编号下的子项。不能只过一个案例就关闭整个项目。
- 每个上游固定目标版本，枚举用户文档、SDK 导出、CLI 命令、工具与事件、配置项、UI 操作、持久表与测试。每个入口记载来源位置、触发条件、不同结果、限制、实现者、案例与证据。重复项可共享实现，原入口与语义差异必须保留。受限项目仅查允许使用的公开行为资料。
- **实接** 需要真实平台运行。**运行端** 要接原客户端或扩展入口。**外部互操作** 优先使用进程或协议。**行为复用** 优先使用现成公开接口和兼容组件。**边界对照** 仅据允许的公开行为独立设计。方式只约束实现途径，不删除需求。其余 60 项贡献的独有功能也要交付，跨平台共用能力无需重复造 60 个专用客户端。
- 许可一栏是原调研记录，只作复核线索。复用具体文件前重新核对该提交、目录、依赖、署名和再分发条件。无法确认时通过公开接口或独立实现。未经同意不引入新依赖，不把限制性材料复制进代码、夹具或测试。P35、P49 保留旧索引但不以受限实现为开发输入。
- 下列 M 编号为初始归属，阶段见[能力表](agentkernel-v2-capabilities.md)。所有 P 案例须在 G8 前关闭，G0 全量核对发现的新能力继续追加。未覆盖、证据不足和缺少访问条件单列，不折算为已交付。

| 项目 | 用法 | 关联模块 M | 必过案例 |
|---|---|---|---|
| [P01 T3 Code](#p01) | 实接 | 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16 17 18 19 | 同一父线程的两份报告到达时用户先停止，重启不能把合并通知变成新一轮。 |
| [P02 Orca](#p02) | 实接 | 02 03 04 05 06 07 08 09 10 11 12 13 14 16 17 18 19 | 旧 worker 晚交、当前轮待人工审批且远端掉线，不能错结任务或归还进程位。 |
| [P03 Paseo](#p03) | 实接 | 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16 17 18 19 | 双端同会话的两份审查倒序，已结算后插件重启，只补未送达的消息。 |
| [P04 Vibe Kanban](#p04) | 行为复用 | 05 09 11 14 16 | 覆盖单条后续指令和保留有序队列两种模式分测，被替换项可追溯，取消不误发。 |
| [P05 Paradev（原 Superset）](#p05) | 行为复用 | 02 04 05 07 08 09 | 对话并发先饱和、全局随后饱和，排队和拒绝分开。保存成功通知失败仅补送一次。 |
| [P06 OpenChamber](#p06) | 行为复用 | 02 04 05 08 09 12 18 | 角色空闲但独占资源被锁，界面和派发决定一致。解锁后只启动一次。 |
| [P07 cmux](#p07) | 外部互操作 | 04 05 06 10 16 | 权限等待时多个窗格来信，保留邮箱，核准后只唤醒对应窗格。 |
| [P08 AutoMaker](#p08) | 行为复用 | 03 08 11 13 14 | 手动任务插队后自动循环重读容量，阻塞的高优先级卡片不能抢占名额。 |
| [P09 Xum（原 Mux）](#p09) | 外部互操作 | 02 03 06 08 09 11 | 单槽父任务让位，子项结束后仅原授权拥有者可继续。 |
| [P10 Coder Agents（接替 Coder Tasks）](#p10) | 外部互操作 | 02 05 07 08 12 | 订阅断开且临近超时时已有完成记录，轮询补读后不新建一次执行。 |
| [P11 HAPI](#p11) | 外部互操作 | 02 04 05 10 12 | 远端首次派发后 Hub 收回执，按原消息分别报告完成、无答复、取消和离线。 |
| [P12 dmux](#p12) | 行为复用 | 02 09 11 16 | 同一需求启动两个候选工作树，重建窗格不重复建树或重跑任务。 |
| [P13 KanDev](#p13) | 外部互操作 | 04 05 07 11 12 | 重启复用队列号，发送状态和查回任务结果分别验证，共享目录冲突可见。 |
| [P14 CodeNomad](#p14) | 行为复用 | 02 03 07 13 15 | 改版计划复用会话，旧尝试结果仍属于原步骤，不能解除新版依赖。 |
| [P15 AionUi](#p15) | 行为复用 | 02 04 06 10 14 17 | 团队中途换人，旧成员无权代答新成员审批，已授权的共享看板仍可查看。 |
| [P16 Emdash Classic](#p16) | 行为复用 | 02 07 09 11 | 准备目录中断后重试，旧清理事件不能释放本次工作区。 |
| [P17 Jean](#p17) | 行为复用 | 02 05 10 11 15 | 换后端时先结算已有成果，交接摘要受限但未完成工作仍独立可查。 |
| [P18 CodexMonitor](#p18) | 行为复用 | 02 05 10 11 16 | 同一线程同时有编辑队列、原生子会话和已交成果，三者分开展示。 |
| [P19 Happy 与 Happy Agent](#p19) | 行为复用 | 02 04 08 12 16 17 | 跨设备只发现已共享会话。深度上限对嵌套子任务生效，不误禁合法同级通信。 |
| [P20 CloudCLI（Claude Code UI）](#p20) | 外部互操作 | 05 10 16 | 移动端追加遇提供方不支持，明确排队或拒绝，当前轮不被暗中停止。 |
| [P21 Agent Deck](#p21) | 行为复用 | 02 04 09 15 16 | 终端停在等用户输入时不报成功，显式提交结果后才可附摘要交接。 |
| [P22 Herdr](#p22) | 行为复用 | 04 09 10 16 | 发送文本回显、窗口静默和读取断线均无法伪造完成证据。 |
| [P23 Warp](#p23) | 外部互操作 | 02 03 16 18 | 界面根据有证据的父子关系展示进度，权限外的服务端状态保持未知。 |
| [P24 Zed](#p24) | 外部互操作 | 02 10 15 16 17 | ACP 对接可继续会话时复用原上下文，只读观察对象拒绝控制操作。 |
| [P25 VS Code（Code - OSS）](#p25) | 行为复用 | 02 03 08 10 16 | 同步子调用、后台任务和独立用户窗口分别计数，达到深度上限可诊断。 |
| [P26 Cline](#p26) | 行为复用 | 02 03 04 14 16 | 沿用任务板和团队日志，依赖被阻塞时成员上线不能触发提前完成。 |
| [P27 oh-my-codex（OMX）](#p27) | 行为复用 | 02 04 05 07 09 16 | 租约交给新成员后重放旧更新和旧通知，不能改写当前结果或重复唤醒。 |
| [P28 oh-my-openagent](#p28) | 边界对照 | 02 08 09 10 | 同模型两个等待者同时取消和释放，计数收敛，后续请求照常放行。 |
| [P29 Multica](#p29) | 边界对照 | 02 05 07 13 14 | 工单执行期间新评论到达再重试，待办仍保留新要求且原会话可查。 |
| [P30 Gas City](#p30) | 行为复用 | 03 05 08 13 14 | 同一批工作被三种触发源唤醒，重查全部就绪项，避免重复启动。 |
| [P31 Agent Orchestrator（Orchestrator.inc）](#p31) | 行为复用 | 02 04 05 11 14 | PR 变更后重查排队条件，旧轮回复不得算作对新提交的审查。 |
| [P32 Gas Town](#p32) | 行为复用 | 04 05 08 14 18 | 群发与定向邮件不占执行任务上限，批量选择结果能列出跳过原因。 |
| [P33 Claude Squad](#p33) | 外部互操作 | 09 10 11 16 | 窗格丢失、提示等待和输出变化分开，恢复后回到原工作树。 |
| [P34 Agent of Empires](#p34) | 行为复用 | 02 05 08 09 10 11 12 | 接管现存 ACP 进程不重复扣位，停机和新建并发也不超限。 |
| [P35 NTM（Named Tmux Manager）](#p35) | 边界对照 | 02 04 09 11 16 | 身份绑定晚于窗格重建时禁止误投，文件冲突须在派发前可见。 |
| [P36 Codex CLI](#p36) | 运行端 | 02 04 05 08 10 | 邮箱活动能结束等待但不能自动结单，结果按委派与提交标识关联。 |
| [P37 OpenCode](#p37) | 运行端 | 02 04 05 07 10 | 同一子会话连续承接两项任务，合并通知保留两个可单独验证的结果。 |
| [P38 Gemini CLI](#p38) | 运行端 | 02 07 08 10 12 | A2A 断流后先查原任务和上下文，超时只取消有权取消的一项。 |
| [P39 goose](#p39) | 行为复用 | 02 03 06 08 10 | 越过父会话发起续办被拒，授权接管后原任务仍只执行一次。 |
| [P40 OpenHands Software Agent SDK](#p40) | 行为复用 | 02 03 07 10 15 | 父会话重开后找回工具任务和子会话对应关系，用后续对话补办未完步骤。 |
| [P41 Symphony](#p41) | 行为复用 | 02 07 08 10 11 14 | 重复工单先对账，运行中、需要人回答、无活动与真正失败分四种处理。 |
| [P42 Paperclip](#p42) | 行为复用 | 02 04 06 07 08 14 | 两个执行者并发签出同一工单，只有一个获得执行权，新评论进入待办。 |
| [P43 OpenClaw](#p43) | 行为复用 | 02 03 05 07 08 | 子任务已结束但通知失败，先补通知，迟到更正保留且不重跑。 |
| [P44 Hermes Agent](#p44) | 行为复用 | 02 07 08 09 14 | 旧 PID 仍活、当前尝试失联、内存压力升高，按实际身份限流和回收。 |
| [P45 AgentScope](#p45) | 行为复用 | 02 03 04 06 08 | 同成员依序执行且审批不被插队，另一成员可独立完成。 |
| [P46 Agent Relay SDK](#p46) | 行为复用 | 04 05 07 10 12 | 无节点时按策略等待或失败。消息落库和注入会话相隔一轮仍能追查。 |
| [P47 Agentproto Runtime](#p47) | 行为复用 | 03 04 05 06 10 | 两份子结果之间夹入人工请求，合并不吞用户输入，审批者身份不变。 |
| [P48 Agentbox（rlaope）](#p48) | 行为复用 | 01 05 08 10 18 | 单租户持续抢占时后到租户获得空位，超时、队满与回调异常彼此隔离。 |
| [P49 MCP Agent Mail（Rust）](#p49) | 边界对照 | 04 05 09 11 | 预约到期可以重新申请，确认邮件不能释放构建名额或结束任务。 |
| [P50 Rivet Sandbox Agent](#p50) | 行为复用 | 02 07 10 12 | 沙箱连接身份变化后找回原会话，断流不重新派发。 |
| [P51 Crew（dichovsky）](#p51) | 行为复用 | 02 04 06 07 14 | 提交后等待独立复核，改派状态、事件和通知原子提交，拒绝自审。 |
| [P52 LangGraph](#p52) | 行为复用 | 03 07 13 15 | 并行分支一成一败，恢复只补失败分支，同轮更新按屏障可见。 |
| [P53 Microsoft Agent Framework](#p53) | 行为复用 | 03 04 06 07 13 | 同一条边两封消息有序，不同边可并发，检查点同时恢复等待请求和未送消息。 |
| [P54 CrewAI](#p54) | 行为复用 | 02 03 04 15 | 同步步骤等待必要异步结果，专家只读取指定前置上下文。 |
| [P55 OpenAI Agents SDK Python](#p55) | 行为复用 | 02 03 06 10 15 | 专家作为工具返回与接管对话分开，未决审批重启后仍绑定原调用。 |
| [P56 Google ADK Python](#p56) | 行为复用 | 03 08 09 13 15 | 单槽动态派生可完成，汇集时常量输入不重复计算、轮次输入按需刷新。 |
| [P57 Mastra](#p57) | 行为复用 | 01 03 07 08 13 | 限流遍历与固定并行都按步骤名取回结果，两客户端同时恢复仅一份生效。 |
| [P58 Pi 与 pi-durable](#p58) | 运行端 | 02 04 07 10 17 | 通过实际扩展注册委派，父输入撤回后按原请求仍查得到已提交报告。 |
| [P59 Pi Messenger](#p59) | 边界对照 | 03 04 05 07 11 | 一条损坏文件消息与正常消息同批，隔离异常，正常项可读且可关联回复。 |
| [P60 oh-my-claudecode（OMC）](#p60) | 行为复用 | 02 04 06 07 09 16 | 换负责人后重放旧检查点和消息，不能覆盖新执行或重开已批事项。 |
| [P61 Deep Agents（LangChain）](#p61) | 行为复用 | 02 03 05 09 15 | 给后台工作追加指令后迟到的旧成功不结束新请求，主管仍可和用户对话。 |
| [P62 MetaGPT](#p62) | 行为复用 | 02 03 04 08 15 | 公开消息多个角色可见，仅被点名或订阅动作的成员执行，耗尽预算停止。 |
| [P63 Microsoft AutoGen（历史对照）](#p63) | 行为复用 | 03 04 05 13 | 点对点请求有唯一答复，主题级联广播不会把发送方反复卷回同一轮。 |

## 逐项依据

下列观察来自原调研记录，版本以各条链接为准。原报告里“未核实”保留为待查，不能推出上游缺少该功能。既有接入建议用于选择入口，上面的验收与总计划决定实际交付范围。

<a id="p01"></a>

### P01 T3 Code

多 Agent 工作台 · pingdotgg/t3code · MIT（源码，品牌另计） · 实接

- 调度与任务 — 按账号容量与父线程轮换派发，考虑模型额度和工作区，工作流另有并发池。等待中的父线程不应一直占启动许可。
- 消息与协作 — 平台委派有独立任务编号。普通跨线程消息可排队、进入活跃轮次或重启。提供方内部的子会话控制权限不同。
- 恢复与生命周期 — 事件、投影、回执和待执行动作一起提交。完成通知考虑父线程、同批结果与是否已处理。重试可能沿用原运行编号。
- 可取之处 — 在现有投递函数旁只读比较同一事件是否应唤醒、推迟或忽略，复用其原有事务。
- 复核限制 — 将运行编号等同于尝试编号会混淆重试。已有 Effect 调度体系，整套迁移成本很高。
- 归属 — [M01](agentkernel-v2-capabilities.md#m01) [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M06](agentkernel-v2-capabilities.md#m06) [M07](agentkernel-v2-capabilities.md#m07) [M08](agentkernel-v2-capabilities.md#m08) [M09](agentkernel-v2-capabilities.md#m09) [M10](agentkernel-v2-capabilities.md#m10) [M11](agentkernel-v2-capabilities.md#m11) [M12](agentkernel-v2-capabilities.md#m12) [M13](agentkernel-v2-capabilities.md#m13) [M14](agentkernel-v2-capabilities.md#m14) [M15](agentkernel-v2-capabilities.md#m15) [M16](agentkernel-v2-capabilities.md#m16) [M17](agentkernel-v2-capabilities.md#m17) [M18](agentkernel-v2-capabilities.md#m18) [M19](agentkernel-v2-capabilities.md#m19)。验收索引 P01。
- 来源 — [许可](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/LICENSE) · [线程与委派](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/docs/user/subagents.md#L3-L24) · [启动调度](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/DelegateLaunches.ts#L644-L733) · [完成投递](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/Orchestrator.ts#L18669-L18760) · [事务](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/docs/internals/01_architecture.md#L30-L51) · [重试复现讨论](https://github.com/pingdotgg/t3code/issues/65341#issuecomment-8058881337)

<a id="p02"></a>

### P02 Orca

多 Agent 工作台 · stablyai/orca · MIT · 实接

- 调度与任务 — Run 保存协作范围，Task 表达依赖，Dispatch 代表一次具体尝试。由协调者实际派发，未决问题可以阻塞任务。
- 消息与协作 — 编排收件箱支持定向提问和答复。原生聊天 send 与 wait 用请求回执，不能直接把终端当成同类聊天。
- 恢复与生命周期 — 结算任务、结束会话、销毁进程是不同状态。回执无法证明时返回不确定状态，避免从最新聊天猜测。
- 可取之处 — 用任务号与派发号共同限制谁能完成工作。接入时沿用原数据库和终端路由，只提供就绪集合和结果关联。
- 复核限制 — 原生聊天的恢复与调度已经存在。提取某次请求对应回答还需要宿主自己的消息记录和权限。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M06](agentkernel-v2-capabilities.md#m06) [M07](agentkernel-v2-capabilities.md#m07) [M08](agentkernel-v2-capabilities.md#m08) [M09](agentkernel-v2-capabilities.md#m09) [M10](agentkernel-v2-capabilities.md#m10) [M11](agentkernel-v2-capabilities.md#m11) [M12](agentkernel-v2-capabilities.md#m12) [M13](agentkernel-v2-capabilities.md#m13) [M14](agentkernel-v2-capabilities.md#m14) [M16](agentkernel-v2-capabilities.md#m16) [M17](agentkernel-v2-capabilities.md#m17) [M18](agentkernel-v2-capabilities.md#m18) [M19](agentkernel-v2-capabilities.md#m19)。验收索引 P02。
- 来源 — [许可](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/LICENSE) · [编排手册](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/docs/site/content/docs/cli/orchestration.mdx#L30-L66) · [任务表](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/src/main/runtime/orchestration/db/tasks/task-store.ts#L29-L84) · [回执判定](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/src/main/runtime/agent-conversations/agent-conversation-wait.ts#L48-L95) · [生命周期](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/docs/site/content/docs/cli/orchestration.mdx#L215-L227) · [错配反馈](https://github.com/stablyai/orca/issues/76712#issuecomment-7986947961)

<a id="p03"></a>

### P03 Paseo

多 Agent 工作台 · getpaseo/paseo · Apache-2.0（第三方另计） · 实接

- 调度与任务 — 工作流分离执行器、时钟、存储与审批。并发限额与启动频率分开配置。等待中的步骤可让出名额。
- 消息与协作 — 按收件人保存队列，支持追加、排队和中断。显式订阅追踪后代，抑制纯通知触发的双向唤醒。
- 恢复与生命周期 — 守护进程恢复时检查提交证据。提供方接收后会移除排队项。阅读、接单和结果仍需其他证据。
- 可取之处 — 用插件添加授权工具，通过宿主的会话对象派发。已有 workflows 可作为固定流程的对照，避免重复做工作流语言。
- 复核限制 — 提供方可禁用工具，轮次 ID 可能为空。服务端插件不能默认为所有内部子 Agent 代收回执。
- 归属 — [M01](agentkernel-v2-capabilities.md#m01) [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M06](agentkernel-v2-capabilities.md#m06) [M07](agentkernel-v2-capabilities.md#m07) [M08](agentkernel-v2-capabilities.md#m08) [M09](agentkernel-v2-capabilities.md#m09) [M10](agentkernel-v2-capabilities.md#m10) [M11](agentkernel-v2-capabilities.md#m11) [M12](agentkernel-v2-capabilities.md#m12) [M13](agentkernel-v2-capabilities.md#m13) [M14](agentkernel-v2-capabilities.md#m14) [M15](agentkernel-v2-capabilities.md#m15) [M16](agentkernel-v2-capabilities.md#m16) [M17](agentkernel-v2-capabilities.md#m17) [M18](agentkernel-v2-capabilities.md#m18) [M19](agentkernel-v2-capabilities.md#m19)。验收索引 P03。
- 来源 — [许可](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/LICENSE) · [工作流包](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/workflows/README.md) · [投递与恢复](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/server/src/server/agent/agent-messages/delivery.ts#L1658-L1679) · [等待与防环](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/docs/agent-lifecycle.md#L19-L22) · [工具入口](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/packages/plugin/src/server/agent-tools.ts#L6-L36) · [独立确认反馈](https://github.com/getpaseo/paseo/issues/11909#issuecomment-7496506605)

<a id="p04"></a>

### P04 Vibe Kanban

多 Agent 工作台 · BloopAI/vibe-kanban · Apache-2.0 · 行为复用

- 调度与任务 — 工作区可并行，每个会话在内存中只存一条后续指令，新指令替换旧指令。当前执行失败或被终止时取走待发项并跳过执行。
- 消息与协作 — 会话接口接收文本和执行器配置，容器在前一轮结束后启动后续请求。这里证实的是发给指定会话的指令，未核实独立 Agent 间的互发协议。
- 恢复与生命周期 — Codex 适配器收到已有会话 ID 会派生新线程。队列用内存映射保存，当前路径未见重启后从草稿自动恢复待发项。
- 可取之处 — 可以在会话取出后续指令时比较按序投递和覆盖旧指令两种策略，验证失败后哪些待发工作仍值得保留。
- 复核限制 — 覆盖旧指令可能符合交互预期，改成全量投递会执行过期要求。服务端使用 Rust，引入只支持 TypeScript 的包还有跨语言成本。
- 归属 — [M05](agentkernel-v2-capabilities.md#m05) [M09](agentkernel-v2-capabilities.md#m09) [M11](agentkernel-v2-capabilities.md#m11) [M14](agentkernel-v2-capabilities.md#m14) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P04。
- 来源 — [许可](https://github.com/BloopAI/vibe-kanban/blob/09576b3e6589abe3ee11d090fc1abd506bc39272/LICENSE) · [社区维护公告](https://www.vibekanban.com/blog/shutdown) · [每会话一条待发消息](https://github.com/BloopAI/vibe-kanban/blob/09576b3e6589abe3ee11d090fc1abd506bc39272/crates/services/src/services/queued_message.rs#L31-L71) · [后续执行与失败分支](https://github.com/BloopAI/vibe-kanban/blob/09576b3e6589abe3ee11d090fc1abd506bc39272/crates/local-deployment/src/container.rs#L620-L669) · [Codex 会话派生](https://github.com/BloopAI/vibe-kanban/blob/09576b3e6589abe3ee11d090fc1abd506bc39272/crates/executors/src/executors/codex.rs#L606-L632) · [用户提出排队需求](https://github.com/BloopAI/vibe-kanban/issues/527)

<a id="p05"></a>

### P05 Paradev（原 Superset）

多 Agent 工作台 · ParadevAI/Paradev · MIT · 行为复用

- 调度与任务 — 聊天执行器默认每个对话并发三名子 Agent，超额等待。每个运行环境最多六个后台 Agent，超额拒绝，另有限步和限时。
- 消息与协作 — send_message 按名称或 ID 寻址，工作中的 Agent 在下一步前读取消息，已结束的 Agent 可沿用原会话在后台接下新任务。
- 恢复与生命周期 — 宿主保存后台任务记录，新实例把遗留的运行中任务标为 lost 并通知对话。测试覆盖了意外退出后的提示和主动停止时不通知。
- 可取之处 — 在后台任务结束时引入带回执的投递接口，模拟记录已保存但通知发送失败，验证重启后补发且接收方不会重复启动。
- 复核限制 — 现有代码先持久化 notified 再调用投递，失败时记日志。这里只识别出待验证的故障窗口，宿主也可自行修改这一步。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M07](agentkernel-v2-capabilities.md#m07) [M08](agentkernel-v2-capabilities.md#m08) [M09](agentkernel-v2-capabilities.md#m09)。验收索引 P05。
- 来源 — [当前主仓许可](https://github.com/ParadevAI/Paradev/blob/55e028c492034672d81a0832ed259b1b9a3d8036/LICENSE.md) · [工作区与编排入口](https://github.com/ParadevAI/Paradev/blob/55e028c492034672d81a0832ed259b1b9a3d8036/README.md#L18-L28) · [并发与后台限制](https://github.com/ParadevAI/Paradev/blob/55e028c492034672d81a0832ed259b1b9a3d8036/packages/chats-runner/src/subagents/subagents.ts#L28-L55) · [运行中和已结束时的消息路由](https://github.com/ParadevAI/Paradev/blob/55e028c492034672d81a0832ed259b1b9a3d8036/packages/chats-runner/src/subagents/subagents.ts#L753-L800) · [后台任务记录与通知顺序](https://github.com/ParadevAI/Paradev/blob/55e028c492034672d81a0832ed259b1b9a3d8036/packages/chats-runner/src/background/background.ts#L103-L168) · [消息、重启和停止集成测试](https://github.com/ParadevAI/Paradev/blob/55e028c492034672d81a0832ed259b1b9a3d8036/packages/chats-runner/src/subagents/subagents.integration.ts#L442-L599)

<a id="p06"></a>

### P06 OpenChamber

多 Agent 工作台 · openchamber/openchamber · MIT · 行为复用

- 调度与任务 — blockers 同时检查队伍和角色并发、工作者占用、任务依赖及独占资源。界面展示的等待原因和实际放行依据共用一套规则。
- 消息与协作 — 按任务、具名工作者、角色或共享资源寻址。运行中追加指令，排队中并入输入，空闲时新建只读回复任务。同次尝试重复发送返回原回执。
- 恢复与生命周期 — 连接丢失时保留占用。消息和待投递记录一起提交，测试覆盖接收确认丢失后重开存储，沿用原投递 ID 补发并按序处理后续消息。
- 可取之处 — 可以将按收件人状态选择投递方式、限制递归唤醒和持久化回执做成可移植的测试用例，检验同一套决策能否迁移到其他宿主。
- 复核限制 — 现有系统已实现大部分能力，机器授权、工作者身份和持久化事务又与宿主耦合。只提供消息队列和依赖图不足以促成迁移。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M08](agentkernel-v2-capabilities.md#m08) [M09](agentkernel-v2-capabilities.md#m09) [M12](agentkernel-v2-capabilities.md#m12) [M18](agentkernel-v2-capabilities.md#m18)。验收索引 P06。
- 来源 — [许可](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/LICENSE) · [任务放行与阻塞条件](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/packages/web/server/lib/pools/queue.ts#L402-L440) · [消息寻址与去重](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/packages/web/server/lib/pools/messaging.ts#L28-L110) · [资源保留和停止规则](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/packages/web/server/lib/pools/DOCUMENTATION.md#L16-L88) · [空闲工作者与远端投递](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/packages/web/server/lib/pools/DOCUMENTATION.md#L313-L348) · [丢失确认后的同 ID 重投测试](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/packages/web/server/lib/pools/messaging.test.js#L147-L175)

<a id="p07"></a>

### P07 cmux

终端与编辑器 · manaflow-ai/cmux · GPL-3.0-or-later（客户端默认），BUSL-1.1（指定服务端目录） · 外部互操作

- 调度与任务 — Claude Code Teams 把队友放入原生分屏。消息投递按目标会话状态推迟，遇到人工提问、权限或计划确认时等待用户处理。
- 消息与协作 — cmux agent message 支持按工作区发送和按消息 ID 回复。Claude Code 的钩子可唤醒空闲会话，空闲 Codex 则要等下一次提示。
- 恢复与生命周期 — 应用重启可恢复布局，支持的 Agent 可凭已记录的原生会话 ID 续接。投递租约过期后，迟到的确认不会消费收件箱中的消息。
- 可取之处 — 可让调度方按客户端实际能力选择立即唤醒、等待钩子或通知用户，并明确区分已入队、已投递和已读。
- 复核限制 — 已读可以来自手工标记，不能推断任务完成。现有 Swift 存储和客户端钩子已经处理投递，新增依赖仍需适配各客户端的行为。
- 归属 — [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M06](agentkernel-v2-capabilities.md#m06) [M10](agentkernel-v2-capabilities.md#m10) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P07。
- 来源 — [客户端与服务端许可范围](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/LICENSE#L1-L23) · [队友分屏](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/README.md#L82-L86) · [会话恢复范围](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/README.md#L282-L312) · [投递能力和状态](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/docs/agent-messages.md#L17-L43) · [消息认领与租约确认](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/Packages/macOS/CmuxAgentJournal/Sources/CmuxAgentJournal/AgentMessageStore.swift#L202-L251) · [过期认领测试](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/cmuxTests/AgentMessageHookClaimTests.swift#L126-L166)

<a id="p08"></a>

### P08 AutoMaker

多 Agent 工作台 · AutoMaker-Org/automaker · MIT · 行为复用

- 调度与任务 — 按项目和工作树运行自动循环。手工任务可先启动但占用后续自动调度容量。提供全量任务加载器时，先过滤未满足依赖项再按优先级挑选。
- 消息与协作 — 自动循环通过事件总线发布空闲等状态，依赖解析器提供前置任务上下文格式化函数。尚未核实工作者之间是否存在直接消息回执。
- 恢复与生命周期 — 恢复服务读取执行状态和任务文件，识别重启前正在运行的条目。有流水线或已保存的任务输出时尝试续接，否则重新执行。
- 可取之处 — 可把并发容量、依赖和优先级组合成独立的选取函数，先用原有单测验证在手工插队和恢复场景下是否选中相同任务。
- 复核限制 — 已有独立的依赖解析库和调度测试，且项目不再积极维护。适合作为行为对照，不能把它计算为有意引入新包的客户。
- 归属 — [M03](agentkernel-v2-capabilities.md#m03) [M08](agentkernel-v2-capabilities.md#m08) [M11](agentkernel-v2-capabilities.md#m11) [M13](agentkernel-v2-capabilities.md#m13) [M14](agentkernel-v2-capabilities.md#m14)。验收索引 P08。
- 来源 — [维护状态及许可](https://github.com/AutoMaker-Org/automaker/blob/5888d2e6f3618e06762803687ea7b181c10edcbd/LICENSE#L1-L20) · [自动循环与优先级](https://github.com/AutoMaker-Org/automaker/blob/5888d2e6f3618e06762803687ea7b181c10edcbd/apps/server/src/services/auto-loop-coordinator.ts#L166-L249) · [依赖与上下文接口](https://github.com/AutoMaker-Org/automaker/blob/5888d2e6f3618e06762803687ea7b181c10edcbd/libs/dependency-resolver/src/index.ts#L1-L19) · [恢复分支](https://github.com/AutoMaker-Org/automaker/blob/5888d2e6f3618e06762803687ea7b181c10edcbd/apps/server/src/services/recovery-service.ts#L197-L328) · [优先级与依赖组合测试](https://github.com/AutoMaker-Org/automaker/blob/5888d2e6f3618e06762803687ea7b181c10edcbd/apps/server/tests/unit/services/auto-loop-coordinator.test.ts#L500-L663)

<a id="p09"></a>

### P09 Xum（原 Mux）

多 Agent 工作台 · coder/xum · AGPL-3.0-only · 外部互操作

- 调度与任务 — 按活动 Agent 任务与工作区回合合计计算空位。调度前先让前台等待者登记，以免并发上限只有一时父任务等待子任务而卡死。
- 消息与协作 — 向工作区发送消息时检查委派归属和停止状态。已委派回合仅允许拥有者续接，其他发送者需等其结束，避免干扰该回合的结果。
- 恢复与生命周期 — 每次执行尝试有独立的持久化结束回执。重启后先读结果报告，再参考回执判定是否已结束，写回执失败时不把执行标为已结算。
- 可取之处 — 把父任务让出容量和后续恢复的边界转为测试案例，检验单槽嵌套委派时能否继续推进且只接收当前尝试的报告。
- 复核限制 — 已有调度和尝试级回执。单一后端写下的回执不能替另一后端证明任务结束，外部库也不能单靠任务 ID 判断。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M06](agentkernel-v2-capabilities.md#m06) [M08](agentkernel-v2-capabilities.md#m08) [M09](agentkernel-v2-capabilities.md#m09) [M11](agentkernel-v2-capabilities.md#m11)。验收索引 P09。
- 来源 — [更名公告](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/README.md#L9-L21) · [包许可](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/package.json#L10-L13) · [父任务让出容量](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/src/node/services/taskService.ts#L20990-L21160) · [消息归属校验](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/src/node/services/taskService.ts#L14016-L14051) · [回执与迟到的报告](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/src/node/services/subagentAttemptSettlements.ts#L9-L35) · [回执写入失败测试](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/src/node/services/taskService.settlementReceipts.test.ts#L587-L625)

<a id="p10"></a>

### P10 Coder Agents（接替 Coder Tasks）

多 Agent 工作台 · coder/coder · AGPL-3.0（仓库根许可），部署按产品许可分档 · 外部互操作

- 调度与任务 — 社区版与 Premium 版在同一部署内最多同时运行五个活跃 Agent，超出排队。AI Premium 版采用共享时长额度。
- 消息与协作 — 父对话可委派并行子 Agent。发送消息或中断时先核实目标属于其后代，向忙碌子对话发送的消息采用运行中追加模式。
- 恢复与生命周期 — 对话存储独立于工作区，重建工作区后可续接。等待结果时组合状态订阅和轮询，若等待超时会再次读取状态再决定是否报告超时。
- 可取之处 — 将临近超时收到完成事件、订阅断开后轮询补读等条件整理成跨宿主测试，验证能否减少误报和重复派工。
- 复核限制 — 服务端用 Go，已有数据库、订阅和权限体系。部署额度由产品许可决定，通用库应让宿主决定容量和身份，不能接管计费。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M05](agentkernel-v2-capabilities.md#m05) [M07](agentkernel-v2-capabilities.md#m07) [M08](agentkernel-v2-capabilities.md#m08) [M12](agentkernel-v2-capabilities.md#m12)。验收索引 P10。
- 来源 — [根目录许可](https://github.com/coder/coder/blob/8540a185e362332d2e2d67d71f1573f66cf0eff2/LICENSE#L1-L9) · [Tasks 迁移说明](https://github.com/coder/coder/blob/8540a185e362332d2e2d67d71f1573f66cf0eff2/docs/coder-agents/tasks-to-chats-migration.md#L1-L21) · [按部署限制并发](https://github.com/coder/coder/blob/8540a185e362332d2e2d67d71f1573f66cf0eff2/docs/coder-agents/licensing-usage.md#L8-L52) · [子任务并行和会话恢复](https://github.com/coder/coder/blob/8540a185e362332d2e2d67d71f1573f66cf0eff2/docs/coder-agents/index.md#L114-L142) · [等待复查和子会话消息](https://github.com/coder/coder/blob/8540a185e362332d2e2d67d71f1573f66cf0eff2/coderd/x/chatd/subagent_operations.go#L71-L568) · [持久化父子关系测试](https://github.com/coder/coder/blob/8540a185e362332d2e2d67d71f1573f66cf0eff2/coderd/x/chatd/subagent_test.go#L18-L71)

<a id="p11"></a>

### P11 HAPI

多 Agent 工作台 · tiann/hapi · AGPL-3.0-only（CLI），仓库根许可 AGPL-3.0 · 外部互操作

- 调度与任务 — spawn_peer 创建会话并要求首条消息送入。ping_peer 自动判断能否插入当前回合，否则排队。默认拒绝联系离线会话，显式选择唤醒才恢复。
- 消息与协作 — 默认不等待回复。调用者可选择本地等待或委托 Hub 收取回执，后者可合并同时完成的多条答复，每个会话最多等待五十条。
- 恢复与生命周期 — 本地等待依赖调用进程，Pi 交由 Hub 处理。显式指定 Hub 后可跨重启恢复等待，唤醒父会话失败时推迟投递。
- 可取之处 — 为使用 REST 的外部调度器提供按消息 ID 查询终态的接口，以便区分有回复、无回复、已取消和进程终止，不必解析会话文本。
- 复核限制 — 用户提出的外部查询诉求还未证明需要新依赖。已有 Hub 内部回执、重试和归并逻辑，维护者也可直接开放查询。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M10](agentkernel-v2-capabilities.md#m10) [M12](agentkernel-v2-capabilities.md#m12)。验收索引 P11。
- 来源 — [仓库许可](https://github.com/tiann/hapi/blob/ce0b83ecdf83dc623d111ae04d244558e7238406/LICENSE#L1-L8) · [CLI 许可](https://github.com/tiann/hapi/blob/ce0b83ecdf83dc623d111ae04d244558e7238406/cli/package.json#L1-L8) · [消息模式与两种等待路径](https://github.com/tiann/hapi/blob/ce0b83ecdf83dc623d111ae04d244558e7238406/docs/guide/peer-sessions.md#L36-L93) · [Hub 重启后的回执恢复](https://github.com/tiann/hapi/blob/ce0b83ecdf83dc623d111ae04d244558e7238406/hub/src/sync/sessionReceiptService.ts#L451-L501) · [重启后投递测试](https://github.com/tiann/hapi/blob/ce0b83ecdf83dc623d111ae04d244558e7238406/hub/src/sync/sessionReceiptService.test.ts#L1321-L1353) · [外部客户端查询诉求](https://github.com/tiann/hapi/issues/3191)

<a id="p12"></a>

### P12 dmux

终端与编辑器 · standardagents/dmux · MIT · 行为复用

- 调度与任务 — 启动时可为同一提示选择多个 Agent，每个任务使用独立窗格、工作树和分支。已核实并行启动，未核实全局并发上限与公平队列。
- 消息与协作 — 宿主提供创建窗格、工作树及关闭窗格等生命周期钩子，可以把任务信息交给脚本。未核实同伴之间的结构化消息回执。
- 恢复与生命周期 — 重建窗格时优先按会话 ID 构造恢复命令，否则使用对应 CLI 的通用恢复模板。没有恢复模板时回退到普通启动。
- 可取之处 — 用稳定任务 ID 关联重建前后的窗格和会话，恢复尚未确定时暂缓重复派发，验证同一工作树不会被重复创建执行窗口。
- 复核限制 — 已有终端恢复与定制钩子。用户报告的重复窗格也可能只需修正进程识别时机，不足以证明需要引入完整的调度通信库。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M09](agentkernel-v2-capabilities.md#m09) [M11](agentkernel-v2-capabilities.md#m11) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P12。
- 来源 — [许可](https://github.com/standardagents/dmux/blob/8cb3d926631a9349ab67f7ece41d218427ac7e24/LICENSE#L1-L12) · [多选启动和恢复能力](https://github.com/standardagents/dmux/blob/8cb3d926631a9349ab67f7ece41d218427ac7e24/README.md#L41-L60) · [窗格生命周期钩子](https://github.com/standardagents/dmux/blob/8cb3d926631a9349ab67f7ece41d218427ac7e24/context/HOOKS.md#L68-L180) · [构造会话恢复命令](https://github.com/standardagents/dmux/blob/8cb3d926631a9349ab67f7ece41d218427ac7e24/src/utils/agentLaunch.ts#L608-L636) · [恢复时重复窗格反馈](https://github.com/standardagents/dmux/issues/81)

<a id="p13"></a>

### P13 KanDev

多 Agent 工作台 · kdlbs/kandev · AGPL-3.0 · 外部互操作

- 调度与任务 — 任务内可以开并行会话，也可创建独立子任务。共享工作区与隔离工作区对应不同文件冲突风险。
- 消息与协作 — message_task_kandev 按目标任务发消息，接收方可向来源任务回复。支持发送者给定操作 ID，超时后只查不发。
- 恢复与生命周期 — 记录区分待决、已提交、拒绝、结果未知。保留期内重复请求返回原回执，过期查不到也不意味着可以重发。
- 可取之处 — 复用“先存意图、重启复用队列编号”的行为。分别定义查询发送状态和取得对应工作结果。
- 复核限制 — 已实现相当完整的投递保障。提交到队列不等于对方已回复。直接复用其 SQL 逻辑还会带入平台数据模型。
- 归属 — [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M07](agentkernel-v2-capabilities.md#m07) [M11](agentkernel-v2-capabilities.md#m11) [M12](agentkernel-v2-capabilities.md#m12)。验收索引 P13。
- 来源 — [许可](https://github.com/kdlbs/kandev/blob/ad5269a4908708e4cf6b63c3316eb5a5b3a644c4/LICENSE) · [多会话与隔离](https://github.com/kdlbs/kandev/blob/ad5269a4908708e4cf6b63c3316eb5a5b3a644c4/docs/public/coordination.md#L25-L104) · [回执协议](https://github.com/kdlbs/kandev/blob/ad5269a4908708e4cf6b63c3316eb5a5b3a644c4/docs/public/agent-communication.md#L72-L150) · [派发记录](https://github.com/kdlbs/kandev/blob/ad5269a4908708e4cf6b63c3316eb5a5b3a644c4/apps/backend/internal/task/repository/sqlite/workflow_wait_dispatch.go#L12-L103)

<a id="p14"></a>

### P14 CodeNomad

多 Agent 工作台 · NeuralNomadsAI/CodeNomad · MIT · 行为复用

- 调度与任务 — Mission 的每次运行保存计划和尝试。子任务可作为父计划中的一步，结束结果返回该步骤，保留旧版本与执行历史。
- 消息与协作 — 用任务、步骤与尝试关联会话。准备发送和确认发送分别记账，适合跨轮次核对问题出自哪次执行。
- 恢复与生命周期 — 持久存储支持暂停、继续和查找活动尝试。相同停止点再次准备发送时可复用已保存的轮次。
- 可取之处 — 借鉴计划版本与执行尝试分离。改过计划后仍要解释某份旧结果属于原来哪一步。
- 复核限制 — 已有递归任务架构与 Rust 存储层。如果只是执行固定依赖树，引入额外 TypeScript 协调器的收益有限。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M07](agentkernel-v2-capabilities.md#m07) [M13](agentkernel-v2-capabilities.md#m13) [M15](agentkernel-v2-capabilities.md#m15)。验收索引 P14。
- 来源 — [许可](https://github.com/NeuralNomadsAI/CodeNomad/blob/b101087e0efbef9e754821c8e85cad3572f1e4da/LICENSE) · [项目与 Missions](https://github.com/NeuralNomadsAI/CodeNomad/blob/b101087e0efbef9e754821c8e85cad3572f1e4da/README.md#L20-L26) · [持久执行记录](https://github.com/NeuralNomadsAI/CodeNomad/blob/b101087e0efbef9e754821c8e85cad3572f1e4da/crates/codenomad-missions/src/store.rs#L437-L552) · [子任务回传](https://github.com/NeuralNomadsAI/CodeNomad/blob/b101087e0efbef9e754821c8e85cad3572f1e4da/crates/codenomad-missions/src/store/children.rs#L1-L65)

<a id="p15"></a>

### P15 AionUi

多 Agent 工作台 · Vizo-AI/AionUi · Apache-2.0 · 行为复用

- 调度与任务 — Leader 通过团队工具分配任务，Teammate 并行执行，可在运行中调整成员。团队文件共享但每位成员独立确认权限。
- 消息与协作 — 通过团队 MCP、异步邮箱和共享任务板协作。桌面桥接区分面向团队的消息和面向指定成员的消息。
- 恢复与生命周期 — 可标记长时间无响应的成员并移除。未从这些接口证实重启时能按每笔派发恢复工作结果。
- 可取之处 — 将团队成员、实际会话和调用权限分别建模，测试动态换人后旧成员能否误报完成。
- 复核限制 — 文档已经覆盖大量团队功能。只增加角色、看板或发消息 API 可能与它的 Team Mode 重复。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M06](agentkernel-v2-capabilities.md#m06) [M10](agentkernel-v2-capabilities.md#m10) [M14](agentkernel-v2-capabilities.md#m14) [M17](agentkernel-v2-capabilities.md#m17)。验收索引 P15。
- 来源 — [许可](https://github.com/Vizo-AI/AionUi/blob/f868eeeb6e499bdd81af2ed9a2ee9441259eb1d9/LICENSE) · [团队模式](https://github.com/Vizo-AI/AionUi/blob/f868eeeb6e499bdd81af2ed9a2ee9441259eb1d9/docs/readme/readme_ch.md#L158-L179) · [桌面消息接口](https://github.com/Vizo-AI/AionUi/blob/f868eeeb6e499bdd81af2ed9a2ee9441259eb1d9/packages/desktop/src/common/adapter/ipcBridge.ts#L1836-L1854) · [成员映射](https://github.com/Vizo-AI/AionUi/blob/f868eeeb6e499bdd81af2ed9a2ee9441259eb1d9/packages/desktop/src/common/adapter/teamMapper.ts)

<a id="p16"></a>

### P16 Emdash Classic

多 Agent 工作台 · generalaction/emdash · Apache-2.0 · 行为复用

- 调度与任务 — 按任务准备 Git 工作树，创建过程分阶段执行。尝试专属的锁标记让清理逻辑能够识别自己创建的工作区。
- 消息与协作 — 通过桌面会话和 Agent 钩子跟踪活动、通知与恢复。会话传输有独立标识，此处没有据此推定工作者之间有持久信箱。
- 恢复与生命周期 — 准备工作区时考虑 Git 锁与创建后期失败。能恢复会话和能取回一次委派结果仍需分别验证。
- 可取之处 — 复用“创建资源的那次尝试才可清理”的规则。工作区准备失败应允许重试，迟到的旧结果不得释放新工作区。
- 复核限制 — 工作树解决了文件冲突的一部分。用户只手工并行比较实现时，自动派发与消息层价值不明显。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M07](agentkernel-v2-capabilities.md#m07) [M09](agentkernel-v2-capabilities.md#m09) [M11](agentkernel-v2-capabilities.md#m11)。验收索引 P16。
- 来源 — [许可](https://github.com/generalaction/emdash/blob/88b3141fbf6d017e37ed981473babd43887f6fd7/LICENSE.md) · [并行与恢复钩子](https://github.com/generalaction/emdash/blob/88b3141fbf6d017e37ed981473babd43887f6fd7/README.md#L23-L60) · [工作树创建](https://github.com/generalaction/emdash/blob/88b3141fbf6d017e37ed981473babd43887f6fd7/packages/core/src/runtimes/workspace-registry/node/create-worktree.ts#L38-L65) · [会话连接](https://github.com/generalaction/emdash/blob/88b3141fbf6d017e37ed981473babd43887f6fd7/packages/wire/src/api/sessions.ts)

<a id="p17"></a>

### P17 Jean

多 Agent 工作台 · coollabsio/jean · Apache-2.0 · 行为复用

- 调度与任务 — 后端在工作结束后先报告结果，再推进原会话等待队列。排队派发和直接发送共用入口但处理方式不同。
- 消息与协作 — 切换执行后端时按历史记录生成交接信息，并控制上下文长度，减少新模型丢失工作背景的概率。
- 恢复与生命周期 — 发送前检查会话与工作区。后端切换可以重建一部分历史，但文本历史不能替代尚未完成的任务清单。
- 可取之处 — 采纳“先结算再开下一轮”的顺序，交接时把未完任务与供模型阅读的上下文分开传递。
- 复核限制 — 已有 Go 服务和工作区管理，切换模型本身不需要独立依赖。需要验证跨会话交接是否还能减少平台维护。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M05](agentkernel-v2-capabilities.md#m05) [M10](agentkernel-v2-capabilities.md#m10) [M11](agentkernel-v2-capabilities.md#m11) [M15](agentkernel-v2-capabilities.md#m15)。验收索引 P17。
- 来源 — [许可](https://github.com/coollabsio/jean/blob/69abaeb54437f40b851ae302c782a8ff85503d22/LICENSE.md) · [工作台](https://github.com/coollabsio/jean/blob/69abaeb54437f40b851ae302c782a8ff85503d22/README.md) · [队列推进](https://github.com/coollabsio/jean/blob/69abaeb54437f40b851ae302c782a8ff85503d22/internal/chat/send.go#L24-L113) · [后端交接](https://github.com/coollabsio/jean/blob/69abaeb54437f40b851ae302c782a8ff85503d22/internal/chat/handoff.go#L14-L96)

<a id="p18"></a>

### P18 CodexMonitor

多 Agent 工作台 · Dimillian/CodexMonitor · MIT · 行为复用

- 调度与任务 — 按工作区启动服务，工作树或克隆隔离操作。前端按线程保存待发输入，有运行或审查中的暂停条件。
- 消息与协作 — 以线程 ID 归并协作参与者，展示昵称和角色。用户对话队列与模型原生子任务属于不同层。
- 恢复与生命周期 — 提供恢复线程、归档与中断。客户端重新显示历史并不能证明某封消息已被模型读取。
- 可取之处 — 用其线程映射作为只读接入案例。对同一父线程分别展示子任务、待发输入和已取得的成果。
- 复核限制 — 对只需要 Codex 原生并行的用户，原生 app-server 已经够用。引入额外协调层需要跨提供方任务需求。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M05](agentkernel-v2-capabilities.md#m05) [M10](agentkernel-v2-capabilities.md#m10) [M11](agentkernel-v2-capabilities.md#m11) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P18。
- 来源 — [许可](https://github.com/Dimillian/CodexMonitor/blob/dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5/LICENSE) · [项目能力](https://github.com/Dimillian/CodexMonitor/blob/dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5/README.md#L11-L22) · [队列释放条件](https://github.com/Dimillian/CodexMonitor/blob/dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5/src/features/threads/hooks/useQueuedSend.ts#L378-L435) · [协作标识](https://github.com/Dimillian/CodexMonitor/blob/dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5/src/utils/threadItems.collab.ts#L10-L65)

<a id="p19"></a>

### P19 Happy 与 Happy Agent

多 Agent 工作台 · slopus/happy · MIT（Happy 主仓） · 行为复用

- 调度与任务 — Happy Agent 对子 Agent 树设置深度和并发上限。区分直接创建的子 Agent 与另一台机器上的已存在会话。
- 消息与协作 — 直接子任务和跨会话对话采用不同入口。跨会话按 Agent ID 定向，默认不依赖全局枚举。
- 恢复与生命周期 — 支持跨设备连接与会话继续。Happy 的消息队列和 Happy Agent 的协作语义来自关联仓库，不能视作所有客户端都有相同能力。
- 可取之处 — 能力发现应尊重用户已共享的范围，别要求列举宿主全部会话。将跨设备身份和实际运行尝试分开。
- 复核限制 — 自身拥有移动连接与会话体系。第三方代码无法仅靠恢复网络连接证明特定任务已经完成。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M08](agentkernel-v2-capabilities.md#m08) [M12](agentkernel-v2-capabilities.md#m12) [M16](agentkernel-v2-capabilities.md#m16) [M17](agentkernel-v2-capabilities.md#m17)。验收索引 P19。
- 来源 — [许可](https://github.com/slopus/happy/blob/06bd759f31136e0d09067f841f9e9f4b8d7470cb/LICENSE) · [应用说明](https://github.com/slopus/happy/blob/06bd759f31136e0d09067f841f9e9f4b8d7470cb/README.md) · [队列实现](https://github.com/slopus/happy/blob/06bd759f31136e0d09067f841f9e9f4b8d7470cb/packages/happy-cli/src/utils/MessageQueue.ts) · [关联项目协作机制](https://github.com/slopus/happy-agent/blob/715e91be850f842603a321a3dd57b899aa4dcf4b/docs/agents-and-collaboration.md#L12-L42) · [定向传递](https://github.com/slopus/happy-agent/blob/715e91be850f842603a321a3dd57b899aa4dcf4b/docs/agents-and-collaboration.md#L157-L198)

<a id="p20"></a>

### P20 CloudCLI（Claude Code UI）

多 Agent 工作台 · siteboon/claudecodeui · AGPL-3.0 · 外部互操作

- 调度与任务 — 在 Agent 执行时允许下一条提示排队、延后发送，是否能追加到当前轮次取决于提供方。
- 消息与协作 — 客户端识别输入回显，服务端按当前会话调用提供方的 steer。显示了子 Agent 事件并不意味着可以给每个子 Agent 下发独立命令。
- 恢复与生命周期 — 支持历史检索与会话恢复。当前查看的接口没有证明能按委派编号跨重启确认每份业务结果。
- 可取之处 — 把运行中追加、排队、拒绝定义成不同结果，避免在不支持追加时擅自中断现有任务。
- 复核限制 — 若使用者只要一个统一聊天入口，自带能力已足够。仅在需要跨任务结果订阅时考虑引入依赖。
- 归属 — [M05](agentkernel-v2-capabilities.md#m05) [M10](agentkernel-v2-capabilities.md#m10) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P20。
- 来源 — [许可](https://github.com/siteboon/claudecodeui/blob/06a97a38ecf6a05475b2f89e55d67173b057520a/LICENSE) · [支持范围](https://github.com/siteboon/claudecodeui/blob/06a97a38ecf6a05475b2f89e55d67173b057520a/README.md#L50-L58) · [输入能力](https://github.com/siteboon/claudecodeui/blob/06a97a38ecf6a05475b2f89e55d67173b057520a/src/modules/chat/hooks/useChatComposerState.ts#L67-L151) · [运行时转发](https://github.com/siteboon/claudecodeui/blob/06a97a38ecf6a05475b2f89e55d67173b057520a/server/modules/providers/services/provider-runtime.service.ts#L120-L129)

<a id="p21"></a>

### P21 Agent Deck

终端与编辑器 · asheshgoplani/agent-deck · MIT · 行为复用

- 调度与任务 — 协调者启动一个或多个工作者，按会话状态变更接收通知。每轮停止都可能只是在等输入，不能直接算完成。
- 消息与协作 — 工作者用专门的完成标记和简短摘要回报。跨后端交接可以把受限长度的会话历史带给另一工具。
- 恢复与生命周期 — 有按会话排队发送的入口。交接重建上下文，不证明交接前每一项外部动作的结果都已核对。
- 可取之处 — 让终端提供方显式报告完成，区分工作结果、用户需要回答的问题和一般空闲事件。
- 复核限制 — 依赖文本尾部的完成信号适合轻量集成，但不能像可信执行器回执那样证明任务身份和最终结果。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M09](agentkernel-v2-capabilities.md#m09) [M15](agentkernel-v2-capabilities.md#m15) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P21。
- 来源 — [许可](https://github.com/asheshgoplani/agent-deck/blob/e6f480d7747589573d48850b3204a3f5efb05345/LICENSE) · [协调者](https://github.com/asheshgoplani/agent-deck/blob/e6f480d7747589573d48850b3204a3f5efb05345/docs/guide/conductor.md) · [完成约定](https://github.com/asheshgoplani/agent-deck/blob/e6f480d7747589573d48850b3204a3f5efb05345/skills/agent-deck/references/sub-agents.md#L70-L95) · [切换后端](https://github.com/asheshgoplani/agent-deck/blob/e6f480d7747589573d48850b3204a3f5efb05345/internal/session/handoff.go#L28-L97) · [排队发送](https://github.com/asheshgoplani/agent-deck/blob/e6f480d7747589573d48850b3204a3f5efb05345/cmd/agent-deck/session_send_queue_cmd.go)

<a id="p22"></a>

### P22 Herdr

终端与编辑器 · herdrdev/herdr · Apache-2.0 · 行为复用

- 调度与任务 — 组织单位是会话、工作区、标签和窗格。多个终端可以独立执行，侧栏汇总 Agent 活动状态。
- 消息与协作 — 命令接口可发送文本、读取内容和等待特定输出。它为会话之间的协作提供通道，不天然携带问题与答案的对应关系。
- 恢复与生命周期 — 脱离界面后仍由服务持有终端，适合客户端断开再接回。不能从中推断主机重启后必然延续同一进程。
- 可取之处 — 用作低能力终端适配的对照，测试只有文本和等待信号时是否能避免把输入回显当作回答。
- 复核限制 — 对只需接回原终端的开发者，持久终端已经解决主要需求。统一任务层要证明能增加有效的结构化回报。
- 归属 — [M04](agentkernel-v2-capabilities.md#m04) [M09](agentkernel-v2-capabilities.md#m09) [M10](agentkernel-v2-capabilities.md#m10) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P22。
- 来源 — [许可](https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/LICENSE) · [后台服务](https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/README.md#L26-L38) · [会话结构](https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/distribution/agent-guide.md#L8-L24) · [窗格命令及测试](https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/src/cli/pane.rs#L305-L385)

<a id="p23"></a>

### P23 Warp

终端与编辑器 · warpdotdev/warp · AGPL-3.0（主仓主体），UI 框架 MIT · 外部互操作

- 调度与任务 — 客户端任务结构可以读取父任务依赖，仓库还介绍了分工开发的 Warp Factories。客户端与托管服务分开看。
- 消息与协作 — 客户端能识别子 Agent 工具调用并读取相关会话信息。可用来观察工具运行和界面模型的映射。
- 恢复与生命周期 — 所查客户端代码不能确认云端工厂的调度持久化、接管和消息去重规则，这部分不列为已验证能力。
- 可取之处 — 借鉴从任务记录映射父子关系、对子任务进度做独立展示的思路。只把能够被宿主证明的状态发到 UI。
- 复核限制 — 开源客户端与商业服务范围不同，不能把托管平台宣传的整条工作流当作可嵌入代码。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M16](agentkernel-v2-capabilities.md#m16) [M18](agentkernel-v2-capabilities.md#m18)。验收索引 P23。
- 来源 — [许可](https://github.com/warpdotdev/warp/blob/37ef90c8f83fcbbce6bb9a5df6ad7889744085c3/LICENSE-AGPL) · [UI 许可](https://github.com/warpdotdev/warp/blob/37ef90c8f83fcbbce6bb9a5df6ad7889744085c3/LICENSE-MIT) · [项目范围](https://github.com/warpdotdev/warp/blob/37ef90c8f83fcbbce6bb9a5df6ad7889744085c3/README.md#L30-L59) · [任务与子 Agent 数据结构](https://github.com/warpdotdev/warp/blob/37ef90c8f83fcbbce6bb9a5df6ad7889744085c3/app/src/ai/agent/task/helper.rs#L1-L98)

<a id="p24"></a>

### P24 Zed

终端与编辑器 · zed-industries/zed · GPL-3.0-or-later 为主，标注组件 Apache-2.0 · 外部互操作

- 调度与任务 — 内置工具可将独立任务交给多个子 Agent，支持继续已有子会话。侧栏还可管理不同项目的并行线程。
- 消息与协作 — 新子任务需明确上下文，继续已有会话可沿用其历史。ACP 会话能力决定客户端能否取消子任务。
- 恢复与生命周期 — 用户可以从线程历史回到先前工作。恢复用户视图和恢复一笔仍需回答的委派应分别测试。
- 可取之处 — 构建按能力选择操作的策略。只读观察某个原生子 Agent 时，不能擅自把它纳入可自由派发的池。
- 复核限制 — 宿主是 Rust 编辑器，自有执行工具与线程历史。优先共享协议约定和测试，避免强行塞入 Node 运行时。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M10](agentkernel-v2-capabilities.md#m10) [M15](agentkernel-v2-capabilities.md#m15) [M16](agentkernel-v2-capabilities.md#m16) [M17](agentkernel-v2-capabilities.md#m17)。验收索引 P24。
- 来源 — [许可](https://github.com/zed-industries/zed/blob/a83ce67129ca2ba66addf5f5707cd2aa775f9f5b/LICENSE-GPL) · [分区说明](https://github.com/zed-industries/zed/blob/a83ce67129ca2ba66addf5f5707cd2aa775f9f5b/README.md) · [并行工作](https://github.com/zed-industries/zed/blob/a83ce67129ca2ba66addf5f5707cd2aa775f9f5b/docs/src/ai/parallel-agents.md) · [子任务工具](https://github.com/zed-industries/zed/blob/a83ce67129ca2ba66addf5f5707cd2aa775f9f5b/crates/agent/src/tools/spawn_agent_tool.rs#L15-L55) · [ACP 能力](https://github.com/zed-industries/zed/blob/a83ce67129ca2ba66addf5f5707cd2aa775f9f5b/crates/acp_thread/src/subagents.rs#L12-L38)

<a id="p25"></a>

### P25 VS Code（Code - OSS）

终端与编辑器 · microsoft/vscode · MIT（源码仓库） · 行为复用

- 调度与任务 — 用户可从窗口管理平行工作。在核查的内置 runSubagent 路径中，调用方等待子任务返回，并按会话限制嵌套深度。
- 消息与协作 — 该工具向调用者返回结果，面向用户的消息另行组织。它与整个 Agents 窗口中同时打开的会话不同。
- 恢复与生命周期 — 调用实现接收取消信号。当前工具实现不足以证明断网后每项委派都能按原任务编号恢复。
- 可取之处 — 把同步子调用、长期后台任务和人类独立开启的线程分别处理，避免以窗口数计算实际工作并发。
- 复核限制 — Code - OSS 的许可与产品、扩展和托管功能的使用范围需分别看待。内置子调用已有规范的工具通道。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M08](agentkernel-v2-capabilities.md#m08) [M10](agentkernel-v2-capabilities.md#m10) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P25。
- 来源 — [许可](https://github.com/microsoft/vscode/blob/ad79150669ec7bdb26575cddb46783b9c3595d87/LICENSE.txt) · [内置工具](https://github.com/microsoft/vscode/blob/ad79150669ec7bdb26575cddb46783b9c3595d87/src/vs/workbench/contrib/chat/common/tools/builtinTools/runSubagentTool.ts#L51-L96) · [Agents 窗口](https://github.com/microsoft/vscode-docs/blob/98fd20ed40dfda56a143a4f10fa7f244e70ad07a/docs/agents/run/agents-window.md) · [源码与产品](https://github.com/microsoft/vscode/blob/ad79150669ec7bdb26575cddb46783b9c3595d87/README.md)

<a id="p26"></a>

### P26 Cline

编程引擎与插件 · cline/cline · Apache-2.0 · 行为复用

- 调度与任务 — 团队由协调者管理成员和任务板。任务有负责人、依赖和阻塞状态，团队运行还保留独立进度。
- 消息与协作 — 团队有消息邮箱、共享任务板和任务日志，核心类型区分开始、结束和成员事件，可向协调者汇报。
- 恢复与生命周期 — 团队数据与会话保存在本地数据库，恢复原会话可继续工作。独立外部写入是否成功仍需工具证明。
- 可取之处 — 直接对照已有 Team 类型与生命周期，验证 AgentKernel 是否能适配既有任务板而无需再建一套团队数据库。
- 复核限制 — 所查文档明确 Team Mode 面向 SDK、CLI 和 Kanban。不能将此能力套用到所有 IDE 扩展。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M04](agentkernel-v2-capabilities.md#m04) [M14](agentkernel-v2-capabilities.md#m14) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P26。
- 来源 — [许可](https://github.com/cline/cline/blob/9989d14323e87ca176c90916100e9437751b9129/LICENSE) · [团队模式](https://github.com/cline/cline/blob/9989d14323e87ca176c90916100e9437751b9129/docs/cli/agent-teams.mdx#L6-L39) · [状态类型](https://github.com/cline/cline/blob/9989d14323e87ca176c90916100e9437751b9129/sdk/packages/shared/src/team/types.ts#L9-L119) · [编排实现](https://github.com/cline/cline/blob/9989d14323e87ca176c90916100e9437751b9129/sdk/packages/core/src/extensions/tools/team/multi-agent.ts) · [SDK 示例](https://github.com/cline/cline/blob/9989d14323e87ca176c90916100e9437751b9129/sdk/examples/plugins/agents-squad/README.md)

<a id="p27"></a>

### P27 oh-my-codex（OMX）

编程引擎与插件 · Yeachan-Heo/oh-my-codex · MIT · 行为复用

- 调度与任务 — 任务认领前检查依赖、版本和租约。在锁内确认领取，续租或收回时必须检查当前所有权。
- 消息与协作 — 团队信箱分开记录通知和送达，通过稳定身份匹配消息。适合对照终端唤醒与收件箱状态之间的区别。
- 恢复与生命周期 — 租约到期允许重新评估归属。完成路径还会核对证据。租约过期本身不证明旧执行者已经停止。
- 可取之处 — 提炼“旧持有者不能覆盖新结果”的测试，复用依赖就绪、认领冲突和通知去重等行为约束。
- 复核限制 — 深度依赖其团队目录与 Codex 会话习惯。成熟团队模式已经有任务生命周期，不能再增加第二套认领规则。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M07](agentkernel-v2-capabilities.md#m07) [M09](agentkernel-v2-capabilities.md#m09) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P27。
- 来源 — [许可](https://github.com/Yeachan-Heo/oh-my-codex/blob/aac460253f2772f224e05c5ba0b6f97f63b5d3c9/LICENSE) · [团队模式](https://github.com/Yeachan-Heo/oh-my-codex/blob/aac460253f2772f224e05c5ba0b6f97f63b5d3c9/README.md#L508-L537) · [任务认领](https://github.com/Yeachan-Heo/oh-my-codex/blob/aac460253f2772f224e05c5ba0b6f97f63b5d3c9/src/team/state/tasks.ts#L24-L110) · [完成证据](https://github.com/Yeachan-Heo/oh-my-codex/blob/aac460253f2772f224e05c5ba0b6f97f63b5d3c9/src/team/state/tasks.ts#L230-L274) · [信箱](https://github.com/Yeachan-Heo/oh-my-codex/blob/aac460253f2772f224e05c5ba0b6f97f63b5d3c9/src/team/state/mailbox.ts)

<a id="p28"></a>

### P28 oh-my-openagent

编程引擎与插件 · code-yeongyu/oh-my-openagent · SUL-1.0（受限源码对照） · 边界对照

- 调度与任务 — 按模型、提供方与默认配置解析并发限制，用等待队列取得和归还执行名额。
- 消息与协作 — 委派工具区分前台等待、后台执行与继续已有会话。不同路径对上下文和回报方式有不同要求。
- 恢复与生命周期 — 有取消特定等待者和清空队列的实现。该并发管理对象使用进程内状态，不能据此认为支持跨进程恢复。
- 可取之处 — 参考多个任务同时释放和取消等待时的测试边界。模型容量与宿主的实际可用会话需要一起判断。
- 复核限制 — 采用 Sustainable Use License，单列为行为对照，不列为可直接复制进通用开源包的源码。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M08](agentkernel-v2-capabilities.md#m08) [M09](agentkernel-v2-capabilities.md#m09) [M10](agentkernel-v2-capabilities.md#m10)。验收索引 P28。
- 来源 — [许可](https://github.com/code-yeongyu/oh-my-openagent/blob/5c5c634382340f3d389876822e0a7d762cdc0ef6/LICENSE.md) · [并发管理](https://github.com/code-yeongyu/oh-my-openagent/blob/5c5c634382340f3d389876822e0a7d762cdc0ef6/packages/omo-opencode/src/features/background-agent/concurrency.ts) · [委派路径](https://github.com/code-yeongyu/oh-my-openagent/blob/5c5c634382340f3d389876822e0a7d762cdc0ef6/packages/omo-opencode/src/tools/delegate-task/AGENTS.md)

<a id="p29"></a>

### P29 Multica

任务与组织管理 · multica-ai/multica · Multica License（附加限制，企业目录另计） · 边界对照

- 调度与任务 — 可向 Agent 指派工单、通过评论唤醒或直接对话。后续工作会尝试接续同一工单原有会话。
- 消息与协作 — 按工单和运行组织触发信息。多个唤醒请求可以被归并，测试区分启动前失败与开始执行后的再次尝试。
- 恢复与生命周期 — 上游包含超时重试时保留补充信息、避免重放已归并事件的测试。本次未运行测试。
- 可取之处 — 对照多次重试时如何保存新增问题，核验旧回报不会吞掉用户后来追加的要求。
- 复核限制 — 附加条件明确涉及托管和嵌入场景。仅作公开产品行为对照，不将其标为标准 Apache-2.0 依赖。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M05](agentkernel-v2-capabilities.md#m05) [M07](agentkernel-v2-capabilities.md#m07) [M13](agentkernel-v2-capabilities.md#m13) [M14](agentkernel-v2-capabilities.md#m14)。验收索引 P29。
- 来源 — [许可](https://github.com/multica-ai/multica/blob/4add81837cf815598d06b0a1359f083b91b6edac/LICENSE) · [协作方式](https://github.com/multica-ai/multica/blob/4add81837cf815598d06b0a1359f083b91b6edac/apps/docs/content/docs/agents.mdx#L7-L53) · [唤醒归并测试](https://github.com/multica-ai/multica/blob/4add81837cf815598d06b0a1359f083b91b6edac/server/internal/handler/issue_wakeup_join_test.go#L171-L193) · [多事件重试](https://github.com/multica-ai/multica/blob/4add81837cf815598d06b0a1359f083b91b6edac/server/internal/handler/issue_wakeup_join_test.go#L818-L853)

<a id="p30"></a>

### P30 Gas City

任务与组织管理 · gastownhall/gascity · MIT · 行为复用

- 调度与任务 — 把流程分成有依赖、评审条件和重试规则的工作单元，满足条件后并行派发。控制器统一处理多种唤醒来源。
- 消息与协作 — 通过会话信箱地址和可持久追踪的工作单元管理协作。机器事件、定时扫描与服务通知走统一协调入口。
- 恢复与生命周期 — 按持久记录重新核对期望状态与实际运行情况。崩溃后能继续追踪工作，仍需分开判断某次外部动作的结果。
- 可取之处 — 把“唤醒一次再核对全部就绪工作”作为设计对照，减少每来一个状态事件就重新启动模型的代价。
- 复核限制 — 主实现及其状态基础设施有自己的工作单元约定。已有平台可能更需要可嵌入的规则和兼容测试。
- 归属 — [M03](agentkernel-v2-capabilities.md#m03) [M05](agentkernel-v2-capabilities.md#m05) [M08](agentkernel-v2-capabilities.md#m08) [M13](agentkernel-v2-capabilities.md#m13) [M14](agentkernel-v2-capabilities.md#m14)。验收索引 P30。
- 来源 — [许可](https://github.com/gastownhall/gascity/blob/855bfe3943f192a978ced80163142fbc3f5c0012/LICENSE) · [项目范围](https://github.com/gastownhall/gascity/blob/855bfe3943f192a978ced80163142fbc3f5c0012/README.md#L146-L171) · [唤醒入口](https://github.com/gastownhall/gascity/blob/855bfe3943f192a978ced80163142fbc3f5c0012/cmd/gc/reconcile_wake.go#L13-L57) · [地址解析](https://github.com/gastownhall/gascity/blob/855bfe3943f192a978ced80163142fbc3f5c0012/internal/session/mailbox_address.go)

<a id="p31"></a>

### P31 Agent Orchestrator（Orchestrator.inc）

终端与编辑器 · OrchestratorInc/agent-orchestrator · Apache-2.0（仓库主体） · 行为复用

- 调度与任务 — 主 Agent 拆分工作并在独立 Git 工作树启动多个执行者。聊天任务等待子任务回报及回报触发的轮次结束，终端模式只能证明主轮次结束。
- 消息与协作 — ao send 可等待对应轮次的回复，忙碌时带等待的发送会拒绝。聊天支持中途引导，子任务结果按轮次写回父会话。
- 恢复与生命周期 — 监听器启动后重新扫描未终止的子会话。排队的 CI 与审查提醒在投递前重新检查是否仍适用，已失效的提醒可以撤销。
- 可取之处 — 抽出按轮次追踪进度、排队后复查条件的接口。给接入方一个可撤销的派发记录，让它区分已接受、已投递和子任务已汇报。
- 复核限制 — 已有会话存储和父子汇报机制，替换整套通信的收益有限。0.15.7 的用户报告过忙碌会话跨多轮未取信，当前版本是否重现未核实。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M11](agentkernel-v2-capabilities.md#m11) [M14](agentkernel-v2-capabilities.md#m14)。验收索引 P31。
- 来源 — [仓库许可](https://github.com/OrchestratorInc/agent-orchestrator/blob/ef5c57fd89591c62cdee9da0624120dc57715249/LICENSE) · [并行工作树及反馈流程](https://github.com/OrchestratorInc/agent-orchestrator/blob/ef5c57fd89591c62cdee9da0624120dc57715249/README.md#L34-L64) · [任务完成与等待语义](https://github.com/OrchestratorInc/agent-orchestrator/blob/ef5c57fd89591c62cdee9da0624120dc57715249/docs/cli/README.md#L213-L249) · [子会话恢复与报告](https://github.com/OrchestratorInc/agent-orchestrator/blob/ef5c57fd89591c62cdee9da0624120dc57715249/backend/internal/service/subagent/watcher.go#L139-L318) · [聊天消息投递前复查](https://github.com/OrchestratorInc/agent-orchestrator/blob/ef5c57fd89591c62cdee9da0624120dc57715249/backend/internal/service/chat/queued_revalidate.go#L11-L28) · [忙碌执行者未取信的报告](https://github.com/OrchestratorInc/agent-orchestrator/issues/11461)

<a id="p32"></a>

### P32 Gas Town

终端与编辑器 · gastownhall/gastown · MIT（Gas Town 仓库） · 行为复用

- 调度与任务 — 默认直接派发，启用 max_polecats 后按可用名额、批量上限和就绪工作数量中的最小值派发，显式排除邮件与交接记录。
- 消息与协作 — 邮件按地址路由到相应的 Beads 库，支持定向、群发、队列认领与公告。给运行中会话的唤醒通知和落库信件分开处理。
- 恢复与生命周期 — 交接时先向自己写入接班会话可见的邮件，Dolt 写入失败便中止重启。容量模块提供失败重试或隔离策略。
- 可取之处 — 把纯派发计算独立成可测试函数，返回本轮选中项、跳过项和限制原因，接入者自行保留任务库、消息传输和执行器。
- 复核限制 — 调度已有明确实现及测试。新包若仍要求引入 Beads、Dolt 和专有角色体系，小项目成本高，大项目也难复用原有存储。
- 归属 — [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M08](agentkernel-v2-capabilities.md#m08) [M14](agentkernel-v2-capabilities.md#m14) [M18](agentkernel-v2-capabilities.md#m18)。验收索引 P32。
- 来源 — [仓库许可](https://github.com/gastownhall/gastown/blob/c781c1204077a55db0f0a5413293d518ca69ee43/LICENSE) · [Gas City 推荐及默认派发模式](https://github.com/gastownhall/gastown/blob/c781c1204077a55db0f0a5413293d518ca69ee43/README.md#L5-L129) · [就绪筛选与批量决策](https://github.com/gastownhall/gastown/blob/c781c1204077a55db0f0a5413293d518ca69ee43/internal/scheduler/capacity/pipeline.go#L112-L196) · [队列与公告路由](https://github.com/gastownhall/gastown/blob/c781c1204077a55db0f0a5413293d518ca69ee43/internal/mail/router.go#L855-L926) · [交接写入失败时中止重启](https://github.com/gastownhall/gastown/blob/c781c1204077a55db0f0a5413293d518ca69ee43/internal/cmd/handoff.go#L294-L309) · [派发与故障策略测试](https://github.com/gastownhall/gastown/blob/c781c1204077a55db0f0a5413293d518ca69ee43/internal/scheduler/capacity/pipeline_test.go#L8-L163)

<a id="p33"></a>

### P33 Claude Squad

终端与编辑器 · smtg-ai/claude-squad · AGPL-3.0（仓库，未另核定后续版本选项） · 外部互操作

- 调度与任务 — 用户从 TUI 新建多个实例并选用不同 Agent，在各自分支后台并行运行。未在所查路径发现任务依赖调度或资源配额。
- 消息与协作 — 用户附着到会话继续发指令，程序写入伪终端并读取窗格内容推断变化与提示。未核实存在结构化跨 Agent 信箱。
- 恢复与生命周期 — 暂停时可提交未保存改动并保留分支，恢复时重建工作树。重启后发现 tmux 会话已丢失则标为暂停，保留后续恢复入口。
- 可取之处 — 给简单终端工具提供小型状态适配器，将窗格输出变化、等待输入、会话丢失分别建模，避免静默或断线被当作任务完成。
- 复核限制 — 使用者可以直接接管终端，增加完整的多 Agent 消息系统缺少明确收益。所查测试只能证明会话恢复分支，无法证明任务续跑正确。
- 归属 — [M09](agentkernel-v2-capabilities.md#m09) [M10](agentkernel-v2-capabilities.md#m10) [M11](agentkernel-v2-capabilities.md#m11) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P33。
- 来源 — [仓库许可](https://github.com/smtg-ai/claude-squad/blob/070eb9387cda2be2e64aa1a32ee81be160c457a1/LICENSE.md#L1-L9) · [会话操作与隔离](https://github.com/smtg-ai/claude-squad/blob/070eb9387cda2be2e64aa1a32ee81be160c457a1/README.md#L94-L158) · [终端输入与状态探测](https://github.com/smtg-ai/claude-squad/blob/070eb9387cda2be2e64aa1a32ee81be160c457a1/session/tmux/tmux.go#L239-L268) · [丢失会话转暂停](https://github.com/smtg-ai/claude-squad/blob/070eb9387cda2be2e64aa1a32ee81be160c457a1/session/instance.go#L244-L265) · [暂停与重建工作树](https://github.com/smtg-ai/claude-squad/blob/070eb9387cda2be2e64aa1a32ee81be160c457a1/session/instance.go#L422-L548) · [重启时两种会话状态测试](https://github.com/smtg-ai/claude-squad/blob/070eb9387cda2be2e64aa1a32ee81be160c457a1/session/instance_test.go#L36-L85)

<a id="p34"></a>

### P34 Agent of Empires

终端与编辑器 · agent-of-empires/agent-of-empires · MIT（主体），Apache-2.0（部分超链接代码） · 行为复用

- 调度与任务 — 结构化会话共享 ACP 执行进程上限。新建进程时把内存名额与登记表中存活的进程合并计数，重新接管已有进程不会重复扣减。
- 消息与协作 — aoe send 按会话 ID 或名称寻址。结构化通道区分直接发送、中途引导、排队和已接受的重放，终端通道走独立发送接口。
- 恢复与生命周期 — 发信默认尝试唤醒已停止的会话，可显式关闭。在恢复前核对执行进程与停机记录，区分接管、等待当前轮次结束和重建。
- 可取之处 — 把启动、接管、停机之间的竞态做成可测试的名额管理接口。让宿主提交进程存活证据，按同一执行身份计算实际占用。
- 复核限制 — 已有 Rust 监督器与迁移逻辑，再叠加并发计数器可能重复计算占用。未核实普通 tmux 会话和结构化进程共用这一上限。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M05](agentkernel-v2-capabilities.md#m05) [M08](agentkernel-v2-capabilities.md#m08) [M09](agentkernel-v2-capabilities.md#m09) [M10](agentkernel-v2-capabilities.md#m10) [M11](agentkernel-v2-capabilities.md#m11) [M12](agentkernel-v2-capabilities.md#m12)。验收索引 P34。
- 来源 — [仓库许可](https://github.com/agent-of-empires/agent-of-empires/blob/632eae4d11b2d32e5e09a22981819ebc12975e73/LICENSE) · [持久会话与例外声明](https://github.com/agent-of-empires/agent-of-empires/blob/632eae4d11b2d32e5e09a22981819ebc12975e73/README.md#L80-L126) · [全局上限迁移及测试](https://github.com/agent-of-empires/agent-of-empires/blob/632eae4d11b2d32e5e09a22981819ebc12975e73/src/migrations/v055_global_max_concurrent_workers.rs#L1-L109) · [新建与接管名额判断](https://github.com/agent-of-empires/agent-of-empires/blob/632eae4d11b2d32e5e09a22981819ebc12975e73/src/acp/supervisor/launch.rs#L94-L239) · [消息发送及重放状态](https://github.com/agent-of-empires/agent-of-empires/blob/632eae4d11b2d32e5e09a22981819ebc12975e73/src/cli/send.rs#L13-L63) · [恢复决策与中断轮次](https://github.com/agent-of-empires/agent-of-empires/blob/632eae4d11b2d32e5e09a22981819ebc12975e73/src/server/acp_reconciler/resume.rs#L21-L112)

<a id="p35"></a>

### P35 NTM（Named Tmux Manager）

终端与编辑器 · Dicklesworthstone/ntm · MIT 附加限制条款（受限源码对照） · 边界对照

- 仅保留公开产品概念与本项目自拟场景。身份绑定晚于窗格重建时禁止误投，文件冲突须在派发前可见。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M09](agentkernel-v2-capabilities.md#m09) [M11](agentkernel-v2-capabilities.md#m11) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P35。
- 来源 — [附加许可限制](https://github.com/Dicklesworthstone/ntm/blob/268debf492bc1259bc0c1d2870cc596f9b280c0b/LICENSE#L12-L44) · [作者的项目介绍](https://jeffreyemanuel.com/projects/named-tmux-manager) · [v1.42.0 派发与通知变更](https://github.com/Dicklesworthstone/ntm/releases/tag/v1.42.0) · [窗格身份发布顺序及修复版本](https://github.com/Dicklesworthstone/ntm/issues/255) · [注册成功和响应不一致的问题](https://github.com/Dicklesworthstone/ntm/issues/97)

<a id="p36"></a>

### P36 Codex CLI

编程引擎与插件 · openai/codex · Apache-2.0（开源仓库） · 运行端

- 调度与任务 — 创建子线程前按多 Agent 版本预留驻留名额或检查线程上限。V2 的 wait_agent 可因邮箱活动、用户插入消息或超时返回。
- 消息与协作 — send_message 在 V3 请求唤醒工作线程，其他版本走此处理器时仅排队。发送回执包含接收线程和提交 ID。
- 恢复与生命周期 — 空闲子线程被移出内存后仍可留信。冷恢复的子线程收到消息时按需加载。测试覆盖回收后的消息次序，未验证跨产品恢复。
- 可取之处 — 在外部宿主把每项委派关联到线程和提交 ID，单独记录接单、结果及撤回，避免收到任意消息就结束等待。
- 复核限制 — 已有邮箱、名额管理和顺序测试。仅为同一 Codex 会话树再装一套队列会重复维护状态，版本差异也需要适配。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M08](agentkernel-v2-capabilities.md#m08) [M10](agentkernel-v2-capabilities.md#m10)。验收索引 P36。
- 来源 — [根目录许可](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/LICENSE) · [子线程名额预留](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/agent/control/spawn.rs#L748-L778) · [消息路由与回执](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/agent/control/api.rs#L143-L218) · [不同版本的唤醒策略](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tools/handlers/multi_agents_v2/send_message.rs#L36-L45) · [等待返回条件](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tools/handlers/multi_agents_v2/wait.rs#L87-L108) · [名额与邮箱顺序集成测试](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/tests/suite/agent_mailbox.rs#L310-L515)

<a id="p37"></a>

### P37 OpenCode

编程引擎与插件 · anomalyco/opencode · MIT（开源仓库） · 运行端

- 调度与任务 — subagent 工具立即返回子会话 ID。向正在执行的同一子会话追加指令时，新指令加入当前运行，父会话可继续其他工作。
- 消息与协作 — 子任务通过发件箱向父会话收件箱投递报告并唤醒它。通知 ID 冲突时保留发件箱记录，避免删除尚未投递的报告。
- 恢复与生命周期 — SubagentJob 可在重启后用原通知 ID 恢复等待中的工作。测试覆盖停止时保留运行标记、取消以及多轮工作合并为一次报告。
- 可取之处 — 让一个子会话连续承接两份独立委派，为每项保留单独的任务 ID 和验收条件，核对合并报告到底回答了哪一项。
- 复核限制 — 已有收发件箱和恢复机制。若宿主只关心每个子会话的整体结果，额外逐项回执会增加状态和交互成本。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M07](agentkernel-v2-capabilities.md#m07) [M10](agentkernel-v2-capabilities.md#m10)。验收索引 P37。
- 来源 — [根目录许可](https://github.com/anomalyco/opencode/blob/b3f7f1684bdbf8eb208a9ca1099277e8aaa7855e/LICENSE) · [后台启动与同会话补充指令](https://github.com/anomalyco/opencode/blob/b3f7f1684bdbf8eb208a9ca1099277e8aaa7855e/packages/core/src/tool/plugin/subagent.ts#L52-L58) · [后台任务与重启恢复](https://github.com/anomalyco/opencode/blob/b3f7f1684bdbf8eb208a9ca1099277e8aaa7855e/packages/core/src/session/subagent-job.ts#L77-L126) · [报告投递与冲突处理](https://github.com/anomalyco/opencode/blob/b3f7f1684bdbf8eb208a9ca1099277e8aaa7855e/packages/core/src/session/execution/subagent-report.ts#L149-L203) · [取消、关闭与多轮报告测试](https://github.com/anomalyco/opencode/blob/b3f7f1684bdbf8eb208a9ca1099277e8aaa7855e/packages/core/test/subagent-report.test.ts#L324-L498)

<a id="p38"></a>

### P38 Gemini CLI

编程引擎与插件 · google-gemini/gemini-cli · Apache-2.0（开源仓库） · 运行端

- 调度与任务 — 主 Agent 可自动选择或由用户指定子 Agent。本地子 Agent 有独立上下文、轮数和时长上限，默认禁止递归委派。
- 消息与协作 — 按本地或远端配置及会话开关选择调用器。会话模式下本地调用可订阅进度、传播取消信号，随后等待执行结果。
- 恢复与生命周期 — 远端会话调用器用名称和目标地址索引进程内映射，保留 A2A 的上下文和任务 ID。仅凭该路径不能确认重启后可继续。
- 可取之处 — 将宿主的委派 ID 对应到 A2A 任务和上下文 ID，重连后由支持查询的端点复核，状态未知时保留人工处理入口。
- 复核限制 — 只用本地同步子任务时已有完整调用链。远端是否支持查询、停止和状态保存取决于服务端，包无法单方面保证。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M07](agentkernel-v2-capabilities.md#m07) [M08](agentkernel-v2-capabilities.md#m08) [M10](agentkernel-v2-capabilities.md#m10) [M12](agentkernel-v2-capabilities.md#m12)。验收索引 P38。
- 来源 — [根目录许可](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/LICENSE) · [子 Agent 配置及递归限制](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/docs/core/subagents.md#L362-L395) · [本地及远端调用分流](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/packages/core/src/agents/agent-tool.ts#L169-L210) · [本地进度与终止信号](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/packages/core/src/agents/local-session-invocation.ts#L306-L354) · [跨调用的 A2A 状态](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/packages/core/src/agents/remote-session-invocation.ts#L38-L66) · [远端状态延续测试](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/packages/core/src/agents/remote-session-invocation.test.ts#L215-L267)

<a id="p39"></a>

### P39 goose

编程引擎与插件 · aaif-goose/goose · Apache-2.0（开源仓库） · 行为复用

- 调度与任务 — 状态机默认最多并发五个子 Agent，可用配置调整。未获名额的请求保持待运行，子 Agent 自身不能沿此路径继续派生。
- 消息与协作 — 运行器核对父会话归属，向父会话转发子任务消息。最终输出、失败和取消有不同结果，外部会话不能直接接管子任务。
- 恢复与生命周期 — 从会话历史推导待处理请求，已保存的最后一轮输出可以复用。测试覆盖停止和完成后追加任务，未确认跨宿主迁移。
- 可取之处 — 在父会话之外提供显式交接记录，保留原始委派、执行版本和接管人。经宿主授权再委派，避免新负责人重复派工。
- 复核限制 — 只需本地并发控制和结果汇总时，状态机已经处理。跨会话改派必须符合原父子关系校验，不能靠通用包绕开。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M06](agentkernel-v2-capabilities.md#m06) [M08](agentkernel-v2-capabilities.md#m08) [M10](agentkernel-v2-capabilities.md#m10)。验收索引 P39。
- 来源 — [根目录许可](https://github.com/aaif-goose/goose/blob/250d77def390b48065d22aa8841e1404361b69d8/LICENSE) · [默认并发上限](https://github.com/aaif-goose/goose/blob/250d77def390b48065d22aa8841e1404361b69d8/crates/goose/src/agents/state_machine_builder.rs#L213-L219) · [待处理任务、停止与并发调度](https://github.com/aaif-goose/goose/blob/250d77def390b48065d22aa8841e1404361b69d8/crates/oi-kit-agent/src/subagent.rs#L167-L275) · [父会话校验和已完成结果](https://github.com/aaif-goose/goose/blob/250d77def390b48065d22aa8841e1404361b69d8/crates/goose/src/agents/state_machine/ops_subagent.rs#L105-L152) · [运行及转发结果](https://github.com/aaif-goose/goose/blob/250d77def390b48065d22aa8841e1404361b69d8/crates/goose/src/agents/subagent_handler.rs#L99-L169) · [停止、追问与跨会话测试](https://github.com/aaif-goose/goose/blob/250d77def390b48065d22aa8841e1404361b69d8/crates/goose/src/agents/state_machine/ops_subagent.rs#L491-L589)

<a id="p40"></a>

### P40 OpenHands Software Agent SDK

编程引擎与插件 · OpenHands/software-agent-sdk · MIT（SDK 仓库） · 行为复用

- 调度与任务 — 单次 TaskExecutor 调用会等子任务结束。父 Agent 可让多项工具调用并行，官方出行规划示例把工具并发上限设为二。
- 消息与协作 — 父方发送任务描述和子 Agent 类型，执行器以 TaskObservation 返回任务 ID、状态、结果或错误。后续调用可指定原任务 ID。
- 恢复与生命周期 — 子会话可落盘，恢复先查询 TaskManager 的内存字典。测试覆盖同一管理器内释放再加载，未确认重建管理器后只凭旧 ID 可恢复。
- 可取之处 — 由宿主持久保存父会话、委派和子会话之间的对应关系。重开父会话后核对原记录，再决定续办、重派或提示未知。
- 复核限制 — 已有工具并发和会话保存。短任务无需另装调度库，跨进程接续还需 SDK 暴露恢复入口，外部包单独保存 ID 不够。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M07](agentkernel-v2-capabilities.md#m07) [M10](agentkernel-v2-capabilities.md#m10) [M15](agentkernel-v2-capabilities.md#m15)。验收索引 P40。
- 来源 — [根目录许可](https://github.com/OpenHands/software-agent-sdk/blob/de083aaac0ffa744f25bca5ff09adcd10b892a57/LICENSE) · [出行规划与并行调用示例](https://github.com/OpenHands/software-agent-sdk/blob/de083aaac0ffa744f25bca5ff09adcd10b892a57/examples/01_standalone_sdk/25_agent_delegation.py#L96-L128) · [阻塞执行器与观察结果](https://github.com/OpenHands/software-agent-sdk/blob/de083aaac0ffa744f25bca5ff09adcd10b892a57/openhands-tools/openhands/tools/task/impl.py#L20-L65) · [任务索引与恢复条件](https://github.com/OpenHands/software-agent-sdk/blob/de083aaac0ffa744f25bca5ff09adcd10b892a57/openhands-tools/openhands/tools/task/manager.py#L101-L230) · [未知任务和释放后续办测试](https://github.com/OpenHands/software-agent-sdk/blob/de083aaac0ffa744f25bca5ff09adcd10b892a57/tests/tools/task/test_task_manager.py#L248-L275) · [重新打开父会话的验证程序](https://github.com/OpenHands/software-agent-sdk/blob/de083aaac0ffa744f25bca5ff09adcd10b892a57/.agents/skills/verify-sdk/programs/S11/task_resume_session.py#L1-L82)

<a id="p41"></a>

### P41 Symphony

任务与组织管理 · openai/symphony · Apache-2.0（规范和 Elixir 参考实现） · 行为复用

- 调度与任务 — 先核对运行中工单，再按优先级、创建时间和编号排序。已认领、已运行或阻塞的工单跳过，同时检查全局、工单状态和执行节点的空位。
- 消息与协作 — 编排器通过标准输入输出上的 JSON-RPC 与 Codex 交互，接收回合完成或失败事件。工单评论和状态通常由编码 Agent 写回，供后续协作者读取。
- 恢复与生命周期 — 异常退出后退避重试，等待操作员输入的任务另行阻塞。服务重启时依据工单系统和工作目录恢复，不依赖持久化的编排数据库。
- 可取之处 — 复用先核对再派发的次序，并将需要人工回答和运行故障分开处理。用同一工单重复出现、长时间无事件和人工确认三组用例验收。
- 复核限制 — 适合已有工单和独立工作区的研发项目。移植完整实现会引入跟踪器与 Codex 运行协议，单个进程的认领表也不能证明多实例互斥。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M07](agentkernel-v2-capabilities.md#m07) [M08](agentkernel-v2-capabilities.md#m08) [M10](agentkernel-v2-capabilities.md#m10) [M11](agentkernel-v2-capabilities.md#m11) [M14](agentkernel-v2-capabilities.md#m14)。验收索引 P41。
- 来源 — [许可](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/LICENSE) · [定位与预览范围](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/README.md#L3-L31) · [派发排序与多级并发限制](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/elixir/lib/symphony_elixir/orchestrator.ex#L796-L839) · [Codex 回合协议](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/elixir/lib/symphony_elixir/codex/app_server.ex#L310-L424) · [状态迁移与重启规范](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/SPEC.md#L694-L731) · [卡顿与等待输入测试](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/elixir/test/symphony_elixir/orchestrator_status_test.exs#L903-L1116)

<a id="p42"></a>

### P42 Paperclip

任务与组织管理 · paperclipai/paperclip · MIT（主仓代码） · 行为复用

- 调度与任务 — Agent 被唤醒后读取指派列表，按当前进度、评论触发原因和优先级选单。动工前用运行编号签出工单，其他执行者占用时返回 409 并换单。
- 消息与协作 — 用工单评论、结构化交互和父子任务传递进展。同一 Agent 正在处理工单时，后到的评论或确认回复可排入下一轮，避免并入正在结束的回合。
- 恢复与生命周期 — 恢复逻辑核对签出记录和实际执行记录。测试覆盖签出已结束但执行仍活跃时保留锁，清理失效锁后再推进等待中的消息。
- 可取之处 — 值得复用的是把收到新消息和获得执行权分开。记录后续输入，任务交接时再次检查所有权，再把待处理消息交给下一次运行。
- 复核限制 — 完整方案包含 Node 服务、数据库和组织权限。已有任务表的小项目很难只靠引入库复用其事务和恢复机制，宜先对比原有数据库条件更新。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M06](agentkernel-v2-capabilities.md#m06) [M07](agentkernel-v2-capabilities.md#m07) [M08](agentkernel-v2-capabilities.md#m08) [M14](agentkernel-v2-capabilities.md#m14)。验收索引 P42。
- 来源 — [许可](https://github.com/paperclipai/paperclip/blob/0d51af8c72101547c2bb604f9a08ffe653de556d/LICENSE) · [服务和存储形态](https://github.com/paperclipai/paperclip/blob/0d51af8c72101547c2bb604f9a08ffe653de556d/README.md) · [唤醒与工单签出协议](https://github.com/paperclipai/paperclip/blob/0d51af8c72101547c2bb604f9a08ffe653de556d/docs/guides/agent-developer/heartbeat-protocol.md#L30-L84) · [签出条件与冲突处理](https://github.com/paperclipai/paperclip/blob/0d51af8c72101547c2bb604f9a08ffe653de556d/server/src/services/issues.ts#L15140-L15506) · [后续唤醒判定](https://github.com/paperclipai/paperclip/blob/0d51af8c72101547c2bb604f9a08ffe653de556d/server/src/services/heartbeat/queue.ts#L769-L805) · [失效锁与待处理消息测试](https://github.com/paperclipai/paperclip/blob/0d51af8c72101547c2bb604f9a08ffe653de556d/server/src/__tests__/recovery-stale-issue-lock-sweep.test.ts#L160-L448)

<a id="p43"></a>

### P43 OpenClaw

任务与组织管理 · openclaw/openclaw · MIT（主仓代码） · 行为复用

- 调度与任务 — 普通子任务按发起会话限制并发、活跃子任务数和派生深度。启动时先预留名额，尚未注册完成的子任务也占位，群组收集任务另算。
- 消息与协作 — sessions_spawn 派生子会话并向父会话回报。sessions_send 可向另一个可见会话发送消息并等待回复，等待超时后仍需检查历史来判断是否送达。
- 恢复与生命周期 — 正常关闭后可尝试恢复。网关崩溃时优先投递已保存的答案，否则报告执行结果未知。已报失败的子任务后来成功时，符合条件可再通知一次。
- 可取之处 — 可以复用独立的执行状态与投递状态。子任务完成但父会话还没收到结果时，优先补发已有结果，并保留迟到的更正，避免重复执行。
- 复核限制 — 限制主要按发起会话生效，不能替代整机共享预算。外部执行者可在网关退出后继续运行，跨系统重新派发仍依赖原执行端提供证据。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M05](agentkernel-v2-capabilities.md#m05) [M07](agentkernel-v2-capabilities.md#m07) [M08](agentkernel-v2-capabilities.md#m08)。验收索引 P43。
- 来源 — [许可](https://github.com/openclaw/openclaw/blob/e384f691954cb9f48f1741cbfbb2ed0e09e8d059/LICENSE) · [跨会话消息与子任务](https://github.com/openclaw/openclaw/blob/e384f691954cb9f48f1741cbfbb2ed0e09e8d059/docs/concepts/session-tool.md#L314-L487) · [并发限制与重启语义](https://github.com/openclaw/openclaw/blob/e384f691954cb9f48f1741cbfbb2ed0e09e8d059/docs/tools/subagents/operations.md#L11-L84) · [子任务名额预留](https://github.com/openclaw/openclaw/blob/e384f691954cb9f48f1741cbfbb2ed0e09e8d059/src/agents/child-admission.ts#L41-L107) · [完成消息路由](https://github.com/openclaw/openclaw/blob/e384f691954cb9f48f1741cbfbb2ed0e09e8d059/src/agents/subagents/announce/subagent-announce-delivery.ts#L81-L145) · [并发预留与重复释放测试](https://github.com/openclaw/openclaw/blob/e384f691954cb9f48f1741cbfbb2ed0e09e8d059/src/agents/spawn-plan.admission.test.ts#L26-L74)

<a id="p44"></a>

### P44 Hermes Agent

任务与组织管理 · NousResearch/hermes-agent · MIT（源码，不含上游 OAuth 客户端凭据） · 行为复用

- 调度与任务 — 调度器按优先级和创建时间挑选卡片，内存压力较高时收紧新启动数量。领取时在 SQLite 写事务内重查父任务并原子地登记当前运行。
- 消息与协作 — 执行者从 kanban_show 读取父任务交接、评论和历史尝试。完成时写入摘要和结构化元数据，订阅者可只收通知或唤醒原会话继续处理。
- 恢复与生命周期 — 认领过期后检查本机执行进程和最近心跳。仍有进展的任务可续期，确认失效才回收。真正回收的失败尝试计入连续失败次数，避免无限重派。
- 可取之处 — 将已发出的认领和实际启动的进程分别记录。用先前进程仍活着而当前尝试已死的反例验证回收逻辑，避免仅凭进程号归还名额。
- 复核限制 — 官方多网关部署采用单一调度者，共享看板依赖 SQLite 和 Hermes 身份配置。不能直接当作多个独立服务共同抢占任务的分布式队列。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M07](agentkernel-v2-capabilities.md#m07) [M08](agentkernel-v2-capabilities.md#m08) [M09](agentkernel-v2-capabilities.md#m09) [M14](agentkernel-v2-capabilities.md#m14)。验收索引 P44。
- 来源 — [许可和凭据说明](https://github.com/NousResearch/hermes-agent/blob/b0f071ddd9998a78116cf9cadaceb3826ee70388/LICENSE) · [看板与交接字段](https://github.com/NousResearch/hermes-agent/blob/b0f071ddd9998a78116cf9cadaceb3826ee70388/apps/docs/content/en/user-guide/features/kanban.md#L492-L574) · [单调度者与通知归属](https://github.com/NousResearch/hermes-agent/blob/b0f071ddd9998a78116cf9cadaceb3826ee70388/apps/docs/content/en/user-guide/features/kanban-multi-gateway.md#L7-L30) · [认领与过期回收](https://github.com/NousResearch/hermes-agent/blob/b0f071ddd9998a78116cf9cadaceb3826ee70388/hermes_cli/kanban_db.py#L2118-L2311) · [内存压力与派发顺序](https://github.com/NousResearch/hermes-agent/blob/b0f071ddd9998a78116cf9cadaceb3826ee70388/hermes_cli/kanban_db_dispatch.py#L2055-L2105) · [失效执行者回收测试](https://github.com/NousResearch/hermes-agent/blob/b0f071ddd9998a78116cf9cadaceb3826ee70388/tests/hermes_cli/test_kanban_owner_receipt_reclaim.py#L160-L352)

<a id="p45"></a>

### P45 AgentScope

编排框架 · agentscope-ai/agentscope · Apache-2.0（Python 核心，第三方前端资源另列） · 行为复用

- 调度与任务 — 同一轮的委派按成员分组，不同成员并发，同一成员按调用顺序逐个执行。某成员暂停等待人工确认时，排在其后的同成员工作也保持等待。
- 消息与协作 — 主 Agent 用 TeamAssign 指定成员和任务。成员在自己的上下文中工作，只把最终答复作为工具结果交给主 Agent。此管线内成员不直接互发消息。
- 恢复与生命周期 — 人工回复按 reply_id 送回暂停的成员。并发成员失败或调用方关闭流时，管线取消有关任务并等待它们清理完毕，测试覆盖重复取消。
- 可取之处 — 可借鉴按成员串行、跨成员并行的分组方法。将同一成员的审批等待和下一条任务放在同一队列中，同时让无关成员独立推进。
- 复核限制 — 此处核对的是进程内团队管线，依赖 AgentScope 的状态和事件接口。协程取消测试无法证明跨进程重启恢复或外部命令已经退出。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M04](agentkernel-v2-capabilities.md#m04) [M06](agentkernel-v2-capabilities.md#m06) [M08](agentkernel-v2-capabilities.md#m08)。验收索引 P45。
- 来源 — [许可和第三方声明](https://github.com/agentscope-ai/agentscope/blob/818e574b50e29e6336da88c00e70a3e049cb0e19/LICENSE) · [主从关系与成员上下文](https://github.com/agentscope-ai/agentscope/blob/818e574b50e29e6336da88c00e70a3e049cb0e19/src/agentscope/pipeline/_team_pipeline.py#L116-L165) · [人工回复路由](https://github.com/agentscope-ai/agentscope/blob/818e574b50e29e6336da88c00e70a3e049cb0e19/src/agentscope/pipeline/_team_pipeline.py#L229-L302) · [分组并发和清理](https://github.com/agentscope-ai/agentscope/blob/818e574b50e29e6336da88c00e70a3e049cb0e19/src/agentscope/pipeline/_team_pipeline.py#L375-L521) · [同成员排队测试](https://github.com/agentscope-ai/agentscope/blob/818e574b50e29e6336da88c00e70a3e049cb0e19/tests/pipeline_team_test.py#L1209-L1384) · [并发成员失败与反复取消测试](https://github.com/agentscope-ai/agentscope/blob/818e574b50e29e6336da88c00e70a3e049cb0e19/tests/pipeline_team_cleanup_test.py#L78-L282)

<a id="p46"></a>

### P46 Agent Relay SDK

通信与运行库 · AgentWorkforce/relay · Apache-2.0（SDK） · 行为复用

- 调度与任务 — placement.spawn 默认只选择处理程序在线的节点，无可用节点即失败。调用方可显式开启限时等待，也能限定沙箱节点。
- 消息与协作 — 宿主实现 receiveMessage，通过 DeliveryRunner 消费收件箱。支持立即、下次工具调用或空闲时投递，消息可带幂等键。
- 恢复与生命周期 — 执行端要求稍后投递时记录下次可用时间，明确失败时不再重试，适配器抛错则标为可重试。已接收和已投递都会确认收件。
- 可取之处 — 借鉴它把消息持久化和会话注入分开的设计。允许宿主报告延期原因，再单独记录接收者是否实际启动新一轮。
- 复核限制 — 投递器明确要求服务端维护确认状态，托管会话另需 Relay 核心。已经有消息库和会话服务的宿主需评估双份状态的代价。
- 归属 — [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M07](agentkernel-v2-capabilities.md#m07) [M10](agentkernel-v2-capabilities.md#m10) [M12](agentkernel-v2-capabilities.md#m12)。验收索引 P46。
- 来源 — [节点分配与会话投递契约](https://github.com/AgentWorkforce/relay/blob/6e41f8d6a2baf756a676d9f0c5faaa13a1d64a3e/packages/sdk/README.md#L136-L223) · [受管会话迁移说明](https://github.com/AgentWorkforce/relay/blob/6e41f8d6a2baf756a676d9f0c5faaa13a1d64a3e/packages/sdk/README.md#L226-L243) · [DeliveryRunner 投递与重试分支](https://github.com/AgentWorkforce/relay/blob/6e41f8d6a2baf756a676d9f0c5faaa13a1d64a3e/packages/sdk/src/delivery/runner.ts#L33-L120) · [投递回执和异常测试](https://github.com/AgentWorkforce/relay/blob/6e41f8d6a2baf756a676d9f0c5faaa13a1d64a3e/packages/sdk/src/__tests__/delivery-actions.test.ts#L318-L435) · [SDK 许可证](https://github.com/AgentWorkforce/relay/blob/6e41f8d6a2baf756a676d9f0c5faaa13a1d64a3e/packages/sdk/README.md#L254-L256) · [仓库许可证](https://github.com/AgentWorkforce/relay/blob/6e41f8d6a2baf756a676d9f0c5faaa13a1d64a3e/LICENSE#L1-L18)

<a id="p47"></a>

### P47 Agentproto Runtime

通信与运行库 · agentproto/ts · Apache-2.0（运行时） · 行为复用

- 调度与任务 — createGateway 注册会话和适配器，可启动、驱动或中断子会话。工作流支持阶段屏障，前一阶段结束后再推进后续工作。
- 消息与协作 — 子会话可用 message_parent 回报，其他会话可点名发送。父会话忙时回报排进独立轮次，连续通知可以合并，人类输入保持独立。
- 恢复与生命周期 — session_adopt 允许把指定子会话转给已声明的继任者。文档提示某些唤醒设置下收件箱与接收端各自留存，可能重复展示。
- 可取之处 — 把子会话报告与用户输入区别对待，并测试并发报告合并、用户消息插队、子会话不能代答审批这三种情况。
- 复核限制 — 嵌入网关仍会引入一套会话注册和持久化机制。已有线程系统的宿主需评估身份映射、权限同步和重复唤醒的维护成本。
- 归属 — [M03](agentkernel-v2-capabilities.md#m03) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M06](agentkernel-v2-capabilities.md#m06) [M10](agentkernel-v2-capabilities.md#m10)。验收索引 P47。
- 来源 — [嵌入网关与适配器入口](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/README.md#L1-L34) · [会话和工作流工具](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/README.md#L246-L265) · [消息优先级与重复唤醒边界](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/docs/cli/guides/agent-comms.md#L67-L98) · [子会话转交校验](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/src/orchestration/lineage-tools.ts#L76-L147) · [忙碌父会话与消息来源测试](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/src/__tests__/child-message-turns.test.ts#L121-L386) · [仓库许可证](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/LICENSE#L1-L18)

<a id="p48"></a>

### P48 Agentbox（rlaope）

通信与运行库 · rlaope/agentbox · MIT（Node 包） · 行为复用

- 调度与任务 — 包直接导出 FairScheduler。调用方以用户标识分组排队，可配置全局及每组并发、队列长度和等待超时，无需接管整个会话。
- 消息与协作 — 驱动把各家命令行输出统一为运行事件，同一会话内的任务按到达顺序串行。已查入口未见跨会话收件箱和投递回执。
- 恢复与生命周期 — 每个工作区将各后端的恢复信息写入文件，重启时读回。保存失败会退回冷启动，调度器内存中等待的任务不能据此恢复。
- 可取之处 — 若需求只有公平限流，可先直接评测独立调度类。在同一批并发请求中测后到用户等待、队列拒绝和回调失败隔离。
- 复核限制 — 公平队列以进程内回调为单位。需要让两条长期在线的线程互派任务、等待回报并在重启后接续时，还要补独立的任务记录。
- 归属 — [M01](agentkernel-v2-capabilities.md#m01) [M05](agentkernel-v2-capabilities.md#m05) [M08](agentkernel-v2-capabilities.md#m08) [M10](agentkernel-v2-capabilities.md#m10) [M18](agentkernel-v2-capabilities.md#m18)。验收索引 P48。
- 来源 — [驱动、会话与执行示例](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/README.md#L20-L67) · [单独导出的调度类](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/index.ts#L1-L19) · [调度上限与等待时间实现](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/scheduler/scheduler.ts#L22-L88) · [会话串行与工作区恢复](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/session/manager.ts#L14-L134) · [轮转和失败隔离测试](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/test/scheduler.test.ts#L7-L39) · [仓库许可证](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/LICENSE#L1-L15)

<a id="p49"></a>

### P49 MCP Agent Mail（Rust）

通信与运行库 · Dicklesworthstone/mcp_agent_mail_rust · MIT 附加限制条款（受限源码对照） · 边界对照

- 仅保留公开产品概念与本项目自拟场景。预约到期可以重新申请，确认邮件不能释放构建名额或结束任务。
- 归属 — [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M09](agentkernel-v2-capabilities.md#m09) [M11](agentkernel-v2-capabilities.md#m11)。验收索引 P49。
- 来源 — [项目邮箱与数据存储](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L78-L90) · [文件预约与消息操作示例](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L442-L465) · [构建名额的租约接口](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/crates/mcp-agent-mail-tools/src/build_slots.rs#L700-L799) · [确认操作的恢复实现](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/crates/mcp-agent-mail-tools/src/messaging.rs#L6504-L6550) · [确认重放互斥测试](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/crates/mcp-agent-mail-tools/src/messaging.rs#L12601-L12682) · [许可证与额外限制](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/LICENSE#L1-L47)

<a id="p50"></a>

### P50 Rivet Sandbox Agent

通信与运行库 · rivet-dev/agents · Apache-2.0（sandbox-agent SDK） · 行为复用

- 调度与任务 — 宿主连接沙箱内的服务，按所选 Agent 创建远端会话，维护本地与远端标识的映射。跨任务优先级和依赖安排仍由宿主决定。
- 消息与协作 — 应用通过 session.prompt 向指定会话发送输入并订阅运行事件。已核对的接口面向应用和单个会话，未见直接处理同伴收件确认。
- 恢复与生命周期 — 连接失效时，resumeSession 可保留本地标识，重建远端会话，在下次输入时附加有限的历史文本。该过程不能证明原工具是否执行。
- 可取之处 — 可把沙箱会话作为已有执行后端，借鉴逻辑身份与连接身份分离的设计。重连时先核对原任务，再决定是否重新派工。
- 复核限制 — 需要沙箱侧服务。对于已经维护本地终端和远程连接的平台，重新接入另一套执行接口的成本可能高于单独补齐任务通信。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M07](agentkernel-v2-capabilities.md#m07) [M10](agentkernel-v2-capabilities.md#m10) [M12](agentkernel-v2-capabilities.md#m12)。验收索引 P50。
- 来源 — [沙箱运行方式与支持的客户端](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/README.md#L7-L40) · [单会话发送接口](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/sdks/typescript/src/client.ts#L371-L380) · [会话创建与恢复逻辑](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/sdks/typescript/src/client.ts#L1126-L1205) · [历史回放边界](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/docs/content/docs/session-restoration.mdx#L6-L27) · [失效连接与历史回放测试](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/sdks/typescript/tests/integration.test.ts#L519-L565) · [仓库许可证](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/LICENSE#L1-L18)

<a id="p51"></a>

### P51 Crew（dichovsky）

通信与运行库 · dichovsky/crew · MIT（CLI） · 行为复用

- 调度与任务 — 任务先分配给成员，开始时取得十五分钟租约。执行者提交成果后还要由指定审查者批准，任务才从已提交进入已完成。
- 消息与协作 — 工作区用 SQLite 保存任务通知和收件箱。可选的 tmux 启动器会提示空闲成员检查未读消息，提示本身不传递原文。
- 恢复与生命周期 — 过期租约不能继续提交。创建者或审查者可将已提交或租约过期的工作退回队列，写明原因并重新指派给活跃成员。
- 可取之处 — 借鉴它把任务更新、事件及通知作为一次数据库事务提交的做法，避免改派已生效但新成员没有收到工作通知。
- 复核限制 — 主要入口是命令行及其 JSON 输出。可当作本地协作基线，平台若要在自身数据库事务里更新任务与消息，还需自行适配。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M06](agentkernel-v2-capabilities.md#m06) [M07](agentkernel-v2-capabilities.md#m07) [M14](agentkernel-v2-capabilities.md#m14)。验收索引 P51。
- 来源 — [本地数据与 CLI 调用方式](https://github.com/dichovsky/crew/blob/f329dae74788917034e0dce5a70dc29a605aa8a6/README.md#L7-L49) · [可选的空闲终端通知](https://github.com/dichovsky/crew/blob/f329dae74788917034e0dce5a70dc29a605aa8a6/README.md#L117-L134) · [领取、提交、审批和改派实现](https://github.com/dichovsky/crew/blob/f329dae74788917034e0dce5a70dc29a605aa8a6/src/store/tasks.ts#L395-L618) · [租约到期和审查者权限测试](https://github.com/dichovsky/crew/blob/f329dae74788917034e0dce5a70dc29a605aa8a6/tests/store/tasks.test.ts#L250-L384) · [更新、事件和通知同事务提交](https://github.com/dichovsky/crew/blob/f329dae74788917034e0dce5a70dc29a605aa8a6/src/store/tasks.ts#L1-L8) · [仓库许可证](https://github.com/dichovsky/crew/blob/f329dae74788917034e0dce5a70dc29a605aa8a6/LICENSE#L1-L15)

<a id="p52"></a>

### P52 LangGraph

编排框架 · langchain-ai/langgraph · MIT（Python 图运行时） · 行为复用

- 调度与任务 — Pregel 每轮选出订阅了上轮更新的节点并行执行，轮末统一更新通道。Send 能为不同子任务动态指定输入和目标节点。
- 消息与协作 — 节点订阅和写入通道，同轮写入到下一轮才可见。Topic 可向多个订阅者传值，状态字段的归并规则决定如何合并并发结果。
- 恢复与生命周期 — 配置检查点后按 thread_id 保存进度。同轮部分节点失败时，成功节点已保存的写入可在恢复时复用，避免把整轮再跑一遍。
- 可取之处 — 给每个分支单独保存任务标识和已确认结果。用两个并行分支测试其中一个失败后，重试能否只补全缺失结果。
- 复核限制 — 同轮节点看不到彼此刚写的内容。需要执行中即时发送取消或进度消息时，直接套用轮末同步会拖慢反馈。
- 归属 — [M03](agentkernel-v2-capabilities.md#m03) [M07](agentkernel-v2-capabilities.md#m07) [M13](agentkernel-v2-capabilities.md#m13) [M15](agentkernel-v2-capabilities.md#m15)。验收索引 P52。
- 来源 — [Pregel 调度与通道](https://github.com/langchain-ai/langgraph/blob/5069018864d5f07dd862dce5deceed63de5523da/libs/langgraph/langgraph/pregel/main.py#L476-L528) · [Send 动态分派](https://github.com/langchain-ai/langgraph/blob/5069018864d5f07dd862dce5deceed63de5523da/libs/langgraph/langgraph/types.py#L811-L850) · [检查点与部分写入](https://docs.langchain.com/oss/python/langgraph/checkpointers) · [部分分支失败恢复测试](https://github.com/langchain-ai/langgraph/blob/5069018864d5f07dd862dce5deceed63de5523da/libs/langgraph/tests/test_pregel.py#L936-L1042) · [许可证](https://github.com/langchain-ai/langgraph/blob/5069018864d5f07dd862dce5deceed63de5523da/LICENSE)

<a id="p53"></a>

### P53 Microsoft Agent Framework

编排框架 · microsoft/agent-framework · MIT（Python 工作流核心） · 行为复用

- 调度与任务 — Python 运行器分轮投递消息，不同出边可并行，同一来源经同一条边的消息按发送顺序处理。多个来源汇入同一目标时没有全局顺序。
- 消息与协作 — 执行器用 send_message 发送带来源和可选目标的消息，沿工作流边路由。需要外部输入时用 request_info 发出请求，由请求标识匹配答复。
- 恢复与生命周期 — 启用检查点后，每轮结束保存执行器状态、待发消息和待答请求。Python 1.13.0 起还在初始输入及收到外部答复时保存入口检查点。
- 可取之处 — 为同一发送方和投递路径保留次序，独立路径并行处理。恢复时同时取回未答请求与消息，避免把等待审批误判为空闲。
- 复核限制 — 边内顺序不能推导出跨来源顺序。已有消息总线的应用若只需要给消息排序，完整引入执行器图和检查点存储会增加改造范围。
- 归属 — [M03](agentkernel-v2-capabilities.md#m03) [M04](agentkernel-v2-capabilities.md#m04) [M06](agentkernel-v2-capabilities.md#m06) [M07](agentkernel-v2-capabilities.md#m07) [M13](agentkernel-v2-capabilities.md#m13)。验收索引 P53。
- 来源 — [工作流消息投递次序](https://github.com/microsoft/agent-framework/blob/96af0327d8ab2fbf4597ccd8271c397b44cbf536/python/packages/core/agent_framework/_workflows/_runner.py#L162-L238) · [定向消息及外部请求](https://github.com/microsoft/agent-framework/blob/96af0327d8ab2fbf4597ccd8271c397b44cbf536/python/packages/core/agent_framework/_workflows/_workflow_context.py#L319-L421) · [检查点与恢复](https://learn.microsoft.com/en-us/agent-framework/workflows/checkpoints) · [失败或取消后丢弃暂存状态的修复](https://github.com/microsoft/agent-framework/pull/8819) · [AutoGen 官方归档及迁移声明](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/README.md#L18-L31) · [许可证](https://github.com/microsoft/agent-framework/blob/96af0327d8ab2fbf4597ccd8271c397b44cbf536/LICENSE)

<a id="p54"></a>

### P54 CrewAI

编排框架 · crewAIInc/crewAI · MIT（开源 Python 核心） · 行为复用

- 调度与任务 — 顺序流程按任务列表推进，标记为异步的任务可并行，到下一个同步任务前收集结果。分层流程要求指定管理模型或管理 Agent。
- 消息与协作 — 委派工具把同事角色、任务说明和上下文作为独立参数。任务也可通过 context 指定读取哪些前置任务的输出，缩小传入范围。
- 恢复与生命周期 — 启用检查点后，用 Crew.from_checkpoint 恢复并再次启动，复用已完成任务的输出。也可以用 fork 从同一保存点另开执行分支。
- 可取之处 — 把委派对象、任务内容、所需上下文分开传递，接收方仅读取指定的前置结果。用混合同步和异步任务的测试防止遗漏返回值。
- 复核限制 — 角色委派依赖任务和上下文的业务语义。项目若已决定谁执行任务，再引入管理模型来分配工作会重复决策。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M04](agentkernel-v2-capabilities.md#m04) [M15](agentkernel-v2-capabilities.md#m15)。验收索引 P54。
- 来源 — [任务执行与并发汇集](https://github.com/crewAIInc/crewAI/blob/7122963e4f05905a6c9581f8669830f362b4c5a6/lib/crewai/src/crewai/crew.py#L1594-L1663) · [同事委派工具](https://github.com/crewAIInc/crewAI/blob/7122963e4f05905a6c9581f8669830f362b4c5a6/lib/crewai/src/crewai/tools/agent_tools/delegate_work_tool.py#L8-L29) · [流程与管理者设置](https://docs.crewai.com/v1.15.56/en/concepts/processes) · [恢复及派生新分支](https://docs.crewai.com/v1.15.56/en/concepts/checkpointing) · [混合任务结果保留测试](https://github.com/crewAIInc/crewAI/blob/7122963e4f05905a6c9581f8669830f362b4c5a6/lib/crewai/tests/test_crew.py#L1226-L1288) · [许可证](https://github.com/crewAIInc/crewAI/blob/7122963e4f05905a6c9581f8669830f362b4c5a6/LICENSE)

<a id="p55"></a>

### P55 OpenAI Agents SDK Python

编排框架 · openai/openai-agents-python · MIT（Python SDK） · 行为复用

- 调度与任务 — Runner 逐轮调用模型、执行工具或切换 Agent。官方并行示例用 asyncio.gather 同时发起三次运行，再由另一个 Agent 选择结果。
- 消息与协作 — 用 Agent.as_tool() 时主管接收专家结果并负责最终答复。handoff 让目标 Agent 接管后续对话，直到再次交接或结束运行。
- 恢复与生命周期 — 工具需要批准时，调用方保存 RunState，记录批准或拒绝后继续运行。嵌套 Agent 内的工具审批也可交给最外层调用方处理。
- 可取之处 — 把请求结果和转移会话控制权做成两个明确操作。测试交接后谁有权继续回答，以及跨进程恢复后审批决定是否仍绑定原工具调用。
- 复核限制 — 示例中的并发由调用方组织。只想限制多个独立应用的总并发时，给每个应用接入 Runner 仍需额外协调共享容量。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M06](agentkernel-v2-capabilities.md#m06) [M10](agentkernel-v2-capabilities.md#m10) [M15](agentkernel-v2-capabilities.md#m15)。验收索引 P55。
- 来源 — [Runner 循环与停顿](https://github.com/openai/openai-agents-python/blob/86d3b7358c9c1a08aa1b15361ce2f89bd613eb51/src/agents/run.py#L375-L393) · [并行翻译与候选选择](https://github.com/openai/openai-agents-python/blob/86d3b7358c9c1a08aa1b15361ce2f89bd613eb51/examples/agent_patterns/parallelization.py#L23-L60) · [专家工具和交接](https://openai.github.io/openai-agents-python/multi_agent/) · [人工审批与恢复](https://openai.github.io/openai-agents-python/human_in_the_loop/) · [审批决定序列化测试](https://github.com/openai/openai-agents-python/blob/86d3b7358c9c1a08aa1b15361ce2f89bd613eb51/tests/test_run_state.py#L2788-L2824) · [许可证](https://github.com/openai/openai-agents-python/blob/86d3b7358c9c1a08aa1b15361ce2f89bd613eb51/LICENSE)

<a id="p56"></a>

### P56 Google ADK Python

编排框架 · google/adk-python · Apache-2.0（Python SDK） · 行为复用

- 调度与任务 — Workflow 沿图边调度就绪节点，max_concurrency 限制图调度的并发数。父节点直接等待的动态子调用不占这项配额，以避免互相等待。
- 消息与协作 — 图边传递节点输出。JoinNode 等到所有前置节点完成，按节点名生成结果字典。循环内要等本轮新输出，循环外可沿用初始化结果。
- 恢复与生命周期 — 恢复时扫描会话事件，按节点路径重建子执行记录。官方测试验证节点中断后继续运行时沿用原 run_id，便于关联先前发出的请求。
- 可取之处 — 将父任务等待子调用的情形写进并发测试，特别是只允许一个并发任务时。汇集结果时区分一次性输入与每轮都要重算的输入。
- 复核限制 — 动态 ctx.run_node() 调用不受图的并发上限约束。需要控制整棵任务树的资源时，单靠这个参数会漏算动态子任务。
- 归属 — [M03](agentkernel-v2-capabilities.md#m03) [M08](agentkernel-v2-capabilities.md#m08) [M09](agentkernel-v2-capabilities.md#m09) [M13](agentkernel-v2-capabilities.md#m13) [M15](agentkernel-v2-capabilities.md#m15)。验收索引 P56。
- 来源 — [图调度与并发边界](https://github.com/google/adk-python/blob/d8d8dd31d071a3ca0735599c9a08e3264e6ba0fd/src/google/adk/workflow/_workflow.py#L168-L193) · [事件恢复与执行标识](https://github.com/google/adk-python/blob/d8d8dd31d071a3ca0735599c9a08e3264e6ba0fd/src/google/adk/workflow/_workflow.py#L394-L419) · [按前置节点聚合结果](https://github.com/google/adk-python/blob/d8d8dd31d071a3ca0735599c9a08e3264e6ba0fd/src/google/adk/workflow/_join_node.py#L30-L61) · [中断恢复后复用执行标识的测试](https://github.com/google/adk-python/blob/d8d8dd31d071a3ca0735599c9a08e3264e6ba0fd/tests/unittests/workflow/test_workflow.py#L2291-L2364) · [ParallelAgent 弃用说明](https://github.com/google/adk-python/blob/d8d8dd31d071a3ca0735599c9a08e3264e6ba0fd/src/google/adk/agents/parallel_agent.py#L172-L193) · [许可证](https://github.com/google/adk-python/blob/d8d8dd31d071a3ca0735599c9a08e3264e6ba0fd/LICENSE)

<a id="p57"></a>

### P57 Mastra

编排框架 · mastra-ai/mastra · Apache-2.0（常规源码，ee/ 另授许可，第三方沿用原许可） · 行为复用

- 调度与任务 — parallel 同时运行多个步骤并等全部完成。foreach 逐项执行数组任务，可单独设置并发上限，所查实现默认一次处理一项。
- 消息与协作 — 并行步骤的输出以各自的步骤 ID 为键交给下一步。需要跨步骤共享的数据放进工作流状态，由步骤通过 state 和 setState 读写。
- 恢复与生命周期 — suspend 把当前执行状态保存为快照，配置持久存储后可跨重启恢复。调用方按步骤 ID 提交符合 resumeSchema 的数据继续运行。
- 可取之处 — 同时提供固定步骤并行和按集合限流两种操作。把消息结果按步骤标识归集，并测试两个客户端同时恢复同一次执行时是否都能结束等待。
- 复核限制 — 并行步骤需要等最慢分支结束才继续。只需收到首个合格结果便停止其他分支时，要另行设计胜出判定与取消规则。
- 归属 — [M01](agentkernel-v2-capabilities.md#m01) [M03](agentkernel-v2-capabilities.md#m03) [M07](agentkernel-v2-capabilities.md#m07) [M08](agentkernel-v2-capabilities.md#m08) [M13](agentkernel-v2-capabilities.md#m13)。验收索引 P57。
- 来源 — [并行步骤与集合并发选项](https://github.com/mastra-ai/mastra/blob/830e16928b3dc07a889610589b610a881ae0fc36/packages/core/src/workflows/workflow.ts#L3123-L3391) · [工作流控制流](https://mastra.ai/docs/workflows/control-flow) · [共享状态](https://mastra.ai/docs/workflows/workflow-state) · [挂起与恢复](https://mastra.ai/docs/workflows/suspend-and-resume) · [并发恢复流的测试](https://github.com/mastra-ai/mastra/blob/830e16928b3dc07a889610589b610a881ae0fc36/packages/core/src/workflows/workflow.test.ts#L1731-L1789) · [许可证](https://github.com/mastra-ai/mastra/blob/830e16928b3dc07a889610589b610a881ae0fc36/LICENSE.md)

<a id="p58"></a>

### P58 Pi 与 pi-durable

编程引擎与插件 · earendil-works/pi · MIT（Pi 仓库） · 运行端

- 调度与任务 — Pi CLI 默认不内置子 Agent。示例扩展支持并行和串联。另一个包 pi-durable 能按任务归属等待任一、全部完成或遇错停止。
- 消息与协作 — pi-durable 后台示例为每条委派建立报告任务，用稳定请求 ID 投递 steer 或 followUp，等该次提交有答复后再汇报。
- 恢复与生命周期 — 报告任务以检查点继续，事务记录答复并据请求 ID 去重。示例允许 Esc 撤下父队列里等待的报告，仍需区分已生成和已接收。
- 可取之处 — 把任务归属和逐条报告机制接到已有宿主的会话系统，测试父会话撤回输入后仍可查回子任务结果，无需迁移整套会话。
- 复核限制 — 使用 pi-durable 管理全部对话的项目已有相近能力。示例语义依赖其存储和运行时，对未接入的外部 Agent 不会自动生效。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M07](agentkernel-v2-capabilities.md#m07) [M10](agentkernel-v2-capabilities.md#m10) [M17](agentkernel-v2-capabilities.md#m17)。验收索引 P58。
- 来源 — [根目录许可](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/LICENSE) · [CLI 的扩展边界](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/coding-agent/README.md#L13-L22) · [示例扩展的串联与并发](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/coding-agent/examples/extensions/subagent/index.ts#L709-L817) · [后台委派与逐项报告示例](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/test/examples/22-subagent-background.ts#L74-L125) · [任务归属、等待与取消](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/README.md#L917-L994) · [跨重启检查点恢复示例](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/test/examples/12-recovery.ts#L14-L89) · [实验阶段与运行时范围](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/README.md)

<a id="p59"></a>

### P59 Pi Messenger

编程引擎与插件 · nicobailon/pi-messenger · MIT（package.json 声明，未找到根目录 LICENSE） · 边界对照

- 调度与任务 — Crew 将工作拆成依赖图，按批次启动就绪的执行者。分发前检查审批、修订和尝试次数，超过上限的任务进入阻塞状态。
- 消息与协作 — 按 Agent 名将带独立 ID 和可选 replyTo 的消息写入收件目录，用 Pi 的 steer 触发接收方运行。也支持文件预留。
- 恢复与生命周期 — 启动监听时扫描待处理文件。读取、解析或投递异常时也尝试删除文件以防循环重试，未见此路径等待接收方确认。
- 可取之处 — 可先替换收件处理的失败分支，保留失败消息供查询，按原 ID 核对接收和结果，区分格式错误与暂时离线。
- 复核限制 — 同机共享目录的轻量协作已经可用。若只需即时交流和文件预留，引入持久收件、超时和确认将增加操作成本。
- 归属 — [M03](agentkernel-v2-capabilities.md#m03) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M07](agentkernel-v2-capabilities.md#m07) [M11](agentkernel-v2-capabilities.md#m11)。验收索引 P59。
- 来源 — [包清单中的许可声明](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/package.json#L1-L11) · [依赖图与文件预留](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L63-L127) · [就绪筛选与并发上限](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/crew/handlers/work.ts#L68-L139) · [文件收件、异常及启动扫描](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/store.ts#L951-L1069) · [向 Pi 注入消息](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/index.ts#L137-L191) · [历史消息格式兼容测试](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/tests/store.test.ts#L151-L166)

<a id="p60"></a>

### P60 oh-my-claudecode（OMC）

编程引擎与插件 · Yeachan-Heo/oh-my-claudecode · MIT（OMC 自有代码，第三方组件另计） · 行为复用

- 调度与任务 — 命令行 omc team 启动 tmux 工作进程，与会话内的团队流程不同。认领任务前检查依赖、审批与版本，成功后发放限时租约。
- 消息与协作 — teamSendMessage 按收件人加锁写入带唯一 ID 的消息，并记录事件。邮箱分别标记已通知和已送达，可据此抑制重复投递。
- 恢复与生命周期 — 恢复流程先判断原执行者是否仍在运行，不明时拒绝接管。随后校验检查点、预留任务，让替代执行者接续。测试覆盖长任务续租。
- 可取之处 — 复用租约和检查点交接思路，将跨宿主委派关联到任务版本，验证旧执行者迟到的报告不会覆盖接管后的结果。
- 复核限制 — 原生团队已具备认领、续租和恢复逻辑。只为 OMC 增加第二套所有权记录可能冲突，不能将此能力归给闭源 Claude Code 本体。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M04](agentkernel-v2-capabilities.md#m04) [M06](agentkernel-v2-capabilities.md#m06) [M07](agentkernel-v2-capabilities.md#m07) [M09](agentkernel-v2-capabilities.md#m09) [M16](agentkernel-v2-capabilities.md#m16)。验收索引 P60。
- 来源 — [根目录许可](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/64b4d84ff4f62b68307b01fa052d7dee4002e7d5/LICENSE) · [区分两种团队入口](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/64b4d84ff4f62b68307b01fa052d7dee4002e7d5/README.md#L90-L103) · [任务认领与租约](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/64b4d84ff4f62b68307b01fa052d7dee4002e7d5/src/team/state/tasks.ts#L165-L266) · [邮箱投递与回执](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/64b4d84ff4f62b68307b01fa052d7dee4002e7d5/src/team/team-ops.ts#L1233-L1334) · [替代执行者接续检查点](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/64b4d84ff4f62b68307b01fa052d7dee4002e7d5/src/team/recovery-saga.ts#L88-L212) · [长任务续租测试](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/64b4d84ff4f62b68307b01fa052d7dee4002e7d5/src/team/__tests__/task-claim-renewal.test.ts#L107-L150)

<a id="p61"></a>

### P61 Deep Agents（LangChain）

编排框架 · langchain-ai/deepagents · MIT（Python 开源 SDK） · 行为复用

- 调度与任务 — 同步 task 等子任务返回，异步版本在独立会话中执行并立即交回任务标识。追加指令可选择中断当前执行或排到它后面。
- 消息与协作 — 主管按任务标识检查进度、追加指令或取消任务。Agent Server 可通知主管任务已结束或需要输入，其他兼容服务可由主管主动查询。
- 恢复与生命周期 — 状态中分开保存任务标识和最近一次运行标识。任务从其他客户端恢复后，查询可以跟进新运行，排队追加前的旧通知不会误报整项完成。
- 可取之处 — 让同一任务跨多次执行保持身份，消息携带具体运行标识。测试先追加指令、再收到旧成功消息时，新任务能否继续等待。
- 复核限制 — 异步子任务需要实现 Agent Protocol 的服务端，虽可通过进程内 ASGI 接入，仅靠普通本地函数仍需额外提供这层服务。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M05](agentkernel-v2-capabilities.md#m05) [M09](agentkernel-v2-capabilities.md#m09) [M15](agentkernel-v2-capabilities.md#m15)。验收索引 P61。
- 来源 — [同步和异步子任务对照](https://docs.langchain.com/oss/python/deepagents/async-subagents) · [任务状态与历史运行](https://github.com/langchain-ai/deepagents/blob/e01fa8682445afd1c7a383612f45fb20a25c6f33/libs/deepagents/deepagents/middleware/async_subagents.py#L192-L228) · [排除已被取代的完成通知](https://github.com/langchain-ai/deepagents/blob/e01fa8682445afd1c7a383612f45fb20a25c6f33/libs/deepagents/deepagents/middleware/async_subagents.py#L1775-L1795) · [外部恢复后的追踪测试](https://github.com/langchain-ai/deepagents/blob/e01fa8682445afd1c7a383612f45fb20a25c6f33/libs/deepagents/tests/unit_tests/test_async_subagents.py#L1683-L1695) · [排队追加和历史运行测试](https://github.com/langchain-ai/deepagents/blob/e01fa8682445afd1c7a383612f45fb20a25c6f33/libs/deepagents/tests/unit_tests/test_async_subagents.py#L2364-L2394) · [许可证](https://github.com/langchain-ai/deepagents/blob/e01fa8682445afd1c7a383612f45fb20a25c6f33/LICENSE)

<a id="p62"></a>

### P62 MetaGPT

编排框架 · FoundationAgents/MetaGPT · MIT（开源 Python 仓库） · 行为复用

- 调度与任务 — Team 运行到轮数耗尽或全部角色空闲，每轮先检查预算。环境跳过空闲角色，用 asyncio.gather 并行执行其余角色。
- 消息与协作 — 环境按地址投递到角色信箱，角色再筛选关注的触发动作和点名消息。默认 MGX 公开聊天增加广播地址，普通消息也会点名团队负责人。
- 恢复与生命周期 — Team 将团队和上下文保存到 team.json 并可重新加载。角色恢复时先检查上次观察到的消息，恢复测试区分保留的记忆与临时待办。
- 可取之处 — 把消息可见范围与谁需要行动分开表达。测试一次公开委派能否让其他成员看到进展，同时只有被点名或订阅该动作的角色开始工作。
- 复核限制 — 基础环境在没有匹配收件人时仅记录警告，发布仍返回成功。需要明确送达保证的任务应由接收方另外确认，不能把发布成功当作已接单。
- 归属 — [M02](agentkernel-v2-capabilities.md#m02) [M03](agentkernel-v2-capabilities.md#m03) [M04](agentkernel-v2-capabilities.md#m04) [M08](agentkernel-v2-capabilities.md#m08) [M15](agentkernel-v2-capabilities.md#m15)。验收索引 P62。
- 来源 — [团队运行、默认环境及存取](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/metagpt/team.py#L38-L138) · [地址投递与并发轮次](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/metagpt/environment/base_env.py#L175-L211) · [默认 MGX 广播与负责人路由](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/metagpt/environment/mgx/mgx_env.py#L11-L62) · [动作订阅和信箱筛选](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/metagpt/roles/role.py#L399-L421) · [团队恢复测试](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/tests/metagpt/serialize_deserialize/test_team.py#L73-L118) · [许可证](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/LICENSE)

<a id="p63"></a>

### P63 Microsoft AutoGen（历史对照）

编排框架 · microsoft/autogen · MIT（代码），CC-BY-4.0（文档及其他内容） · 行为复用

- 调度与任务 — Python 单线程运行时通过一个 asyncio 队列按到达顺序投递，另开异步任务并发处理每条消息，因此完成顺序可能不同。
- 消息与协作 — send_message 指定接收方并等待回复。publish_message 将消息发往主题，运行时查找订阅者并跳过已知的发送方，避免原样回送。
- 恢复与生命周期 — save_state 按 Agent 标识保存已实例化对象的状态，load_state 仅加载已注册类型。该运行时明确未包含订阅关系，重启要另行建立。
- 可取之处 — 分开设计需要答复的点对点请求和无需答复的事件广播。用级联发布测试检查发送方排除规则和各轮消息数量，识别重复传播。
- 复核限制 — 微软已归档项目并停止功能、缺陷及安全修复。旧版通信模式仍可参考，新项目若依赖微软维护，应优先评估 Microsoft Agent Framework。
- 归属 — [M03](agentkernel-v2-capabilities.md#m03) [M04](agentkernel-v2-capabilities.md#m04) [M05](agentkernel-v2-capabilities.md#m05) [M13](agentkernel-v2-capabilities.md#m13)。验收索引 P63。
- 来源 — [官方归档日期及只读状态](https://github.com/microsoft/autogen) · [终止维护与迁移声明](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/README.md#L18-L31) · [单队列、消息投递和状态恢复](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-core/src/autogen_core/_single_threaded_agent_runtime.py#L149-L464) · [主题路由与排除发送方](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-core/src/autogen_core/_single_threaded_agent_runtime.py#L557-L625) · [级联发布计数测试](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-core/tests/test_runtime.py#L199-L227) · [代码和文档许可划分](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/README.md#L228-L231)
