# 公开资料限定的五项入口核查

[主表](../../../roadmap/agentkernel-v2-projects.md) · [P28、P29、P35 原增补](p24-p43.md) · [P49、P59 原增补](p44-p63.md) · [验收规则](../../../roadmap/test-spec-agentkernel-v2.md)

2026-12-30 核对公开使用手册、产品文档与发行说明。原项目的必过用例和 S、C、R、X、E 全部保留。下列 U 编号是独立必测项，证据只到 E0。在 AgentKernel 的等价入口用独立输入验收，不复制受限实现、样例或测试。所有操作都是将来验证的输入，本次没有安装、执行或连接服务。

## P28 · OmO

[主项目说明](https://github.com/code-yeongyu/oh-my-openagent/blob/c5e91502165b0d5e709a733ad23c0254b8238253/README.md#L39-L56)已区分原生 senpi 与旧 OpenCode 版本。下表沿用同一提交的用户手册，不把特定客户端的配置或工具外推给另一客户端。

| 编号 | 公开入口和约束 | 正例 | 反例 | 交付 |
|---|---|---|---|---|
| P28.U01 | [两套并发配置](https://github.com/code-yeongyu/oh-my-openagent/blob/c5e91502165b0d5e709a733ad23c0254b8238253/docs/reference/configuration.md#L479-L511) | 分别解析 OpenCode 的 `background_task` 和共享的 `task`。模型设置优先于提供方、默认值，零表示该策略不限 | 配置放错层时明确拒绝。零上限不代表暂停，平台、租户及硬预算仍生效 | M08.2 · G4 策略 |
| P28.U02 | [超时与熔断](https://github.com/code-yeongyu/oh-my-openagent/blob/c5e91502165b0d5e709a733ad23c0254b8238253/docs/reference/configuration.md#L501-L509) | 分测始终没进度、进度中断、会话消失、绝对期限、同步轮询到期及调用次数触顶，分别展示原因 | 心跳不能刷新绝对期限。轮询结束不能解锁实际占用。过期清理不得抹掉未决动作 | M09.4 · G4 执行驱动 |
| P28.U03 | [委派与取消](https://github.com/code-yeongyu/oh-my-openagent/blob/c5e91502165b0d5e709a733ad23c0254b8238253/docs/reference/features.md#L665-L680) | 为只读探索、按类别派发、具名派发、取后台结果和取消分别授权 | 禁用普通递归时，获准的只读研究不能再派写任务。后台查询不附带取消权 | M17.2 · G3 策略 |
| P28.U04 | [旧会话查找](https://github.com/code-yeongyu/oh-my-openagent/blob/c5e91502165b0d5e709a733ad23c0254b8238253/docs/reference/features.md#L701-L727) | 通过项目、时间和稳定标识找回选择器遗漏的旧会话，再核实原待办 | 首屏未列不等于会话不存在。搜索命中不授权续办，不能自动新开重复工作 | M15.2 · G5 历史 |
| P28.U05 | [实验性任务工具](https://github.com/code-yeongyu/oh-my-openagent/blob/c5e91502165b0d5e709a733ad23c0254b8238253/docs/reference/features.md#L736-L779) | 启用后分测创建、查询、列出与更新。核对两个上游和下游关系，独立项并行 | 工具关闭时不得依赖该注册。删除阻塞项不自动生成成功裁决，父项号不能替代依赖边 | M03.1 · G3 任务图 |

## P29 · Multica

[固定说明](https://github.com/multica-ai/multica/blob/4be41e52a018792c7c4ecd284596840ee4101ca8/README.md#L91-L156)列出团队、计划、运行端与终端渠道。下列是查阅日官方托管文档的补充行为。不同部署需分别核对，不据此断定固定版自托管实例具有相同默认策略。

| 编号 | 公开入口和约束 | 正例 | 反例 | 交付 |
|---|---|---|---|---|
| P29.U01 | [Agent 访问范围](https://multica.ai/docs/agents)及[成员角色](https://multica.ai/docs/members-roles) | 管理员能管理但未必能运行私人 Agent。访客在获分享项目中能阅读和评论 | 访客评论不得启动 Agent。不能借管理权限越过执行授权，最后一位所有者不可移除 | M17.1 · G3 权限 |
| P29.U02 | [移除成员](https://multica.ai/docs/members-roles) | 立即撤权，检查其运行端、绑定其运行端及在他人机器上归其所有的 Agent，登记取消未终结工作，保留原协作记录 | 不能一并归档其他所有者的无关工作，不能只凭撤权判进程已停止 | M02.4 · G4 生命周期 |
| P29.U03 | [排队中换人](https://multica.ai/docs/tasks) | 对评论触发的排队执行换人时保存原评论与工单负责人。直接指派则同步修改负责人 | 等得久不能单独判离线。改派与已领取并发时不得悄悄产生第二个执行者 | M14.2 · G5 工单 |
| P29.U04 | [小组转交](https://multica.ai/docs/squads) | 分测回负责人和成员直接交接。直接点名真人时等待该人。两人已互传三轮或 24 小时内已有 20 次转交时回负责人 | 无可启动对象或成员失败不能无限接力。仅被提及的小组不得接管别人负责的工单状态 | M03.3 · G5 编排 |
| P29.U05 | [定时或立即执行](https://multica.ai/docs/autopilots) | 离线触发建工单模式仍建单排队，仅运行模式记录跳过。改时间或时区只影响将来，按实际生效时间复核 | 手动运行不能误扣云端月度自动触发数。额度耗尽跳过计划，不永久停用计划 | M13.3 · G5 触发器 |
| P29.U06 | [Webhook 触发](https://multica.ai/docs/autopilots) | 按原投递号去重，过滤规则任一命中才启动，有稳定键的同笔重试只派一次 | 触发已禁用或不匹配时留忽略记录。无稳定键不得按相同文本声称唯一 | M14.4 · G5 事件接入 |
| P29.U07 | [收件箱](https://multica.ai/docs/inbox) | 委派链保留最初真人，限当前工作域。改派不撤销旧订阅，子项状态可上报父订阅者 | 运行端所有者与触发人不符时拒绝代理读写。清单查询不标已读，子项评论不上报，Agent 不能删除人的提醒 | M04.5 · G3 通信 |
| P29.U08 | [运行端](https://multica.ai/docs/daemon-runtimes)、[隔离边界](https://multica.ai/docs/security-model)与[手机端](https://multica.ai/docs/mobile-app) | 按工作域、机器和工具分别登记。iOS 连接要验证实际 API 目标，运行端按有效系统权限评估 | 手机登录不证明执行端在线。每次独立目录不等于文件系统隔离，非人工自动批准不得通过具名人工关卡 | M12.4 · G5 执行环境 |

## P35 · NTM

依据[作者公开产品说明](https://jeffreyemanuel.com/projects/named-tmux-manager)和 [v1.42.0 发行说明](https://github.com/Dicklesworthstone/ntm/releases/tag/v1.42.0)中的 Upgrade notes、Added 和 Fixed。各行标明定位词。保留原先的上下文轮换反例。

| 编号 | 发行说明中的入口 | 正例 | 反例 | 交付 |
|---|---|---|---|---|
| P35.U01 | [Added](https://github.com/Dicklesworthstone/ntm/releases/tag/v1.42.0) · `WAITING_ON_JOB` | 窗格表面静默、后台命令仍运行时维持占用，真正结束后再判断可派 | 不用无输出时间释放名额或误发下一项 | M09.1 · G4 终端 |
| P35.U02 | [Added](https://github.com/Dicklesworthstone/ntm/releases/tag/v1.42.0) · `--attention-mail-to` | 无活动窗格也能按既有收件人和未读基线等待，按截止时间返回 | 不能隐式认领、重建会话或让别人的未读变化结束这次等待 | M04.3 · G3 信箱 |
| P35.U03 | [Added](https://github.com/Dicklesworthstone/ntm/releases/tag/v1.42.0) · `--refresh-launch` | 区分按旧启动参数恢复、按新模板预览和确认后应用 | 预览不启动。模板或窗格实例改变后拒绝使用旧确认 | M06.5 · G5 终端适配 |
| P35.U04 | [Fixed](https://github.com/Dicklesworthstone/ntm/releases/tag/v1.42.0) · watch/assign | 检查所有祖先的阻塞条件。选择后文件预约才冲突时，同次扫描继续选择其他合格任务 | 已排除任务不能占两次容量。失联发生在送达证据前，须先核对再决定重派 | M08.5 · G4 资源 |
| P35.U05 | [Upgrade notes](https://github.com/Dicklesworthstone/ntm/releases/tag/v1.42.0) · `auto_initiate` | 旧键失效时，机器入口指出字段并停止，交互入口展示警告和生效默认值 | 旧键不能变成对新账号静默切换的授权。执行中不能以自动轮换打断当前工作 | M20.5 · G7 兼容 |

## P49 · MCP Agent Mail

[项目公开工具目录](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L970-L988)列明 9 组 47 个 MCP 工具。按目录原名逐个区分基础设施 4、身份 11、通信 9、联系人 4、预约 5、检索 2、组合操作 4、跨项目聚合 5、构建许可 3。实际部署还需核实[只读资源](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L1079-L1094)的分页与授权。原 P49.E01 至 E03 和下表共同约束各组。只将公开操作作为独立行为要求，不能以目录标题替代实际部署的授权清单。

| 编号 | 公开入口和约束 | 正例 | 反例 | 交付 |
|---|---|---|---|---|
| P49.U01 | [身份生命周期](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L1023-L1048) | 同项目名称按公开规则规范化并保留原拼写。区分更新现有身份与仅创建，退役可获权恢复 | 重注册不复活退役身份，已注销名称不能复用或取回他人历史 | M02.5 · G3 身份 |
| P49.U02 | [权限与身份](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L1010-L1020)及[凭据状态](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L1067-L1071) | 核对完整分页、每项操作实际声明和可用的私密返回路径。分别登记身份、既有会话和权限状态 | 不能将凭据失效当成所有历史会话同时退出。不能在转录或审计包内暴露凭据 | M17.4 · G3 隐私 |
| P49.U03 | [预约重放](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L990-L1006) | 同一操作键、同一规范化请求复核原预约号与原期限，同时单列当前冲突 | 释放或到期后重放原回执不重新获权。部分授予不得自动补满，升级造成不一致先核对 | M09.3 · G4 资源 |
| P49.U04 | [消息与聚合](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L1515-L1543) | 逐人保存已读和确认，项目共享消息收齐所有必要确认才满足保留策略。聚合查询保留原项目与线程 | 跨项目检索不授予发信权。读取监控事件不代表原文已读，不能按一份回执销全员待办 | M04.5 · G3 信箱 |
| P49.U05 | [提交与发布检查](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L1293-L1328) | 按实际提交及其仓库和策略检查。分测重命名两端、多父合并和检查预算触顶 | 警告、检查不完整或旧仓库回执不能批准新提交。放行单项不免除未检查的祖先 | M11.4 · G5 工作区 |
| P49.U06 | [机器人查询](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md#L1176-L1208) | 依据每个命令的输出约定核对线程、信件、预约与状态。区分在线数据与本地回退 | 不能假定所有管道输出都是 JSON，离线仪表盘不授权接管失联任务 | M16.2 · G7 参考 CLI |

## P59 · Pi Messenger

[公开 API 表](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L303-L371)逐行列出协作 12、Crew 19、Team 11、Swarm 4 项。审批拒绝后的修订提示另记，不将提示中出现的名称计作已验证注册。没有依据确认其他安装版本的默认值和开关。

| 编号 | 公开入口和约束 | 正例 | 反例 | 交付 |
|---|---|---|---|---|
| P59.U01 | [聊天面板](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L77-L90) | 分测点名、全体、从成员标签输入和在私信标签输入，分别核对收件范围 | 发送前切换标签或目标退出时不得将私信转成广播 | M04.1 · G7 面板 |
| P59.U02 | [协作与离开](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L61-L75)及[动作表](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L305-L320) | 指定路径只退指定预约，不指定路径按原主体释放全部。退出与主动离开分测 | 迟到离开事件不得释放重连后的新预约或取消其他成员的领取 | M11.2 · G5 预约 |
| P59.U03 | [计划和执行波次](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L98-L127)及[自动启动](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L326-L329) | 计划后自动执行与显式仅计划分测。一次 work 仅一波，自主模式连续到结束或阻塞 | 仅计划不能派工。停止当前项目的自主执行不影响其他项目或证明子进程退出 | M13.4 · G5 编排 |
| P59.U04 | [依赖和通信预算](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L265-L288) | 分测提示型与强制依赖。每个执行者按沟通级别限额，测试零预算、恰好达到和再发一封 | 提示型依赖不能取消必须成功的前置项。消息超额显式拒绝，不静默丢弃或代签审批 | M08.3 · G4 限额 |
| P59.U05 | [技能来源](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L129-L139)与[模型设置](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L218-L245) | 同名技能按用户、扩展、项目的覆盖顺序选择。内联推理等级优先于角色默认且只应用一次 | 未获授权的项目技能或模型不得因覆盖顺序获得额外权限 | M17.3 · G5 扩展 |
| P59.U06 | [团队记忆与领取](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L346-L371)及[状态范围](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md#L389-L415) | 分测章程创建与追加、四类记忆的筛选、项目活动、跨会话成员状态及领取、交还、完成 | 可见名册不授予项目记忆访问权。隐藏上下文不改变实际领取或审批状态 | M15.3 · G5 状态 |

## 不能由本页推断的事项

P28 的实际宿主版本与启用目录、P29 的具体服务版本与组织开关、P35 的实际终端权限、P49 的实际资源分页和 P59 的安装变体没有当前受权实例证据。保留这些差异，G0 核对允许的公开行为，G7 验独立入口，G8 随同一候选复测。无权访问上游实现不构成缩减上述验收的理由。
