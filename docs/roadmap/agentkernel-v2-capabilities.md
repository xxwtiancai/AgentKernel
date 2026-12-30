# AgentKernel v2 能力与平台验收

[总计划与里程碑](prd-agentkernel-v2.md) · [能力与平台验收](agentkernel-v2-capabilities.md) · [63 项来源与复用](agentkernel-v2-projects.md) · [验证与发布门槛](test-spec-agentkernel-v2.md)

**待确认的最低交付范围。** 当前 20 个模块、80 条功能要求、36 条平台专项场景。所有要求均为拟交付，尚未按此标准验收。每条至少有一个正例和一个反例。右栏只列最易误判的一项，不能替代左栏的其他行为。新增能力继续编号，保留来源，不以这张初表代替完整清点。

模块号后的小数点表示稳定的需求编号。G 表示该模块开始承担主要交付的阶段，跨阶段功能按总计划在 G8 逐项结清。其他拟增名表示职责归属，可合并文件或复用现有目录。P 编号链接到[项目复用表](agentkernel-v2-projects.md)，涵盖参考、对照和回归来源，不代表上游对本模块全量支持。

| 模块 | 主要阶段 | 交付位置或复用起点 |
|---|---|---|
| [M01 安装与高级 API](#m01) | G1 | packages/agentkernel、package.json、tests/sdk/types.mts |
| [M02 团队、会话及委派身份](#m02) | G1 | packages/core、docs/architecture/coordination/contract.d.ts |
| [M03 任务图与多 Agent 编排](#m03) | G3 | packages/core/graph.js、拟增 workflow |
| [M04 通信、收件箱与请求](#m04) | G2 | packages/core/plan.js、packages/runtime/team.js、拟增 mailbox |
| [M05 投递、订阅与唤醒](#m05) | G2 | packages/core/plan.js、拟增 delivery |
| [M06 人工干预、审批与交接](#m06) | G3 | 拟增 approvals、packages/core/plan.js |
| [M07 持久化与恢复](#m07) | G3 | examples/sqlite/host.mjs → 拟增 store、outbox、recovery |
| [M08 调度、容量与配额](#m08) | G4 | packages/core/graph.js、packages/scheduler/scheduler.js、拟增 policies |
| [M09 资源和执行生命周期](#m09) | G4 | packages/core/plan.js、拟增 resources、沿用原 Scheduler |
| [M10 运行时适配与执行协议](#m10) | G2 | 拟增 adapters、integrations/paseo、adapters/pi |
| [M11 工作区、文件与交付物](#m11) | G5 | 拟增 workspace、artifacts、examples/worktrees |
| [M12 跨主机、分布式与沙箱](#m12) | G5 | 拟增 placement、remote、examples/opensandbox |
| [M13 持久工作流与自动化](#m13) | G5 | 拟增 workflow、triggers、examples/automation |
| [M14 项目、看板与开发流程](#m14) | G5 | 拟增 integrations、examples/board、examples/review |
| [M15 上下文、共享状态与记忆](#m15) | G5 | 拟增 context、artifacts、workflow |
| [M16 终端、编辑器、桌面与多端界面](#m16) | G6 宿主、G7 通用组件 | 拟增 views、examples/console、examples/editor、examples/terminal |
| [M17 权限、策略与扩展](#m17) | G2 | 拟增 policy、extensions、宿主适配器 |
| [M18 观测、诊断、运维与成本](#m18) | G3 | 拟增 inspect、telemetry、docs/architecture/coordination |
| [M19 平台嵌入与兼容适配](#m19) | G6 | 拟增 integrations/paseo、integrations/t3code、integrations/orca |
| [M20 跨语言与发行](#m20) | G7 | bindings/python、packages/agentkernel、拟增 bindings、docs、发布工作流 |

<a id="m01"></a>

## M01 安装与高级 API

对照 [P01](agentkernel-v2-projects.md#p01) [P03](agentkernel-v2-projects.md#p03) [P48](agentkernel-v2-projects.md#p48) [P57](agentkernel-v2-projects.md#p57)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M01.1 开箱 | 从普通同步或异步函数、已有会话或适配器注册角色。默认单进程、无密钥，按需开启持久化。 | 新目录只安装产物，JS 与 TS 各跑通二角色协作。无可选驱动也能导入。 |
| M01.2 提交 | 单项、批量、幂等提交、可查询句柄、类型化结果和错误，支持流式进度。 | 相同键同载荷拿回同任务，换载荷报冲突。断开监听后仍能按 ID 取结果。 |
| M01.3 组合 | 提供串行、并行、按名汇总、限流遍历、重试、超时、取消、恢复的简写。 | 同一例程用简写和显式事件运行，外部动作、原因与结果一致。 |
| M01.4 兼容 | 保留 Scheduler、createTeam、plan 老入口。提供从内存到持久化、从只读到托管的迁移说明。 | 原有示例不改调用即可运行。切换存储不要求重写业务步骤。 |

<a id="m02"></a>

## M02 团队、会话及委派身份

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P12](agentkernel-v2-projects.md#p12) [P14](agentkernel-v2-projects.md#p14) [P15](agentkernel-v2-projects.md#p15) [P16](agentkernel-v2-projects.md#p16) [P17](agentkernel-v2-projects.md#p17) [P18](agentkernel-v2-projects.md#p18) [P19](agentkernel-v2-projects.md#p19) [P21](agentkernel-v2-projects.md#p21) [P23](agentkernel-v2-projects.md#p23) [P24](agentkernel-v2-projects.md#p24) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P27](agentkernel-v2-projects.md#p27) [P28](agentkernel-v2-projects.md#p28) [P29](agentkernel-v2-projects.md#p29) [P31](agentkernel-v2-projects.md#p31) [P34](agentkernel-v2-projects.md#p34) [P35](agentkernel-v2-projects.md#p35) [P36](agentkernel-v2-projects.md#p36) [P37](agentkernel-v2-projects.md#p37) [P38](agentkernel-v2-projects.md#p38) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P50](agentkernel-v2-projects.md#p50) [P51](agentkernel-v2-projects.md#p51) [P54](agentkernel-v2-projects.md#p54) [P55](agentkernel-v2-projects.md#p55) [P58](agentkernel-v2-projects.md#p58) [P60](agentkernel-v2-projects.md#p60) [P61](agentkernel-v2-projects.md#p61) [P62](agentkernel-v2-projects.md#p62)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M02.1 成员 | 团队、角色、成员、能力、画像、模型偏好、动态加入退出、上下级与任务所有权。 | 审查者换人后旧成员不能代表新成员交付，历史仍能追溯。 |
| M02.2 标识 | 区分任务、计划版本、尝试、执行许可、会话、模型轮次、关联请求和负责人版本。 | 同一会话复用、重试沿用运行号、旧轮迟到三种条件同时出现也不串单。 |
| M02.3 可见性 | 区分可委派成员、平台会话、供应商原生子任务、用户线程及隐藏后台任务。 | 只读子任务可看进度，不能被直接派发、取消或重复计费。 |
| M02.4 所有权 | 支持认领、续租、撤销、接管、交还、负责人变更及转移会话控制。 | 两个接管者并发只有一个获权。跟随角色的问题迁移，具名审批不迁移。 |

<a id="m03"></a>

## M03 任务图与多 Agent 编排

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P14](agentkernel-v2-projects.md#p14) [P23](agentkernel-v2-projects.md#p23) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P30](agentkernel-v2-projects.md#p30) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P43](agentkernel-v2-projects.md#p43) [P45](agentkernel-v2-projects.md#p45) [P47](agentkernel-v2-projects.md#p47) [P52](agentkernel-v2-projects.md#p52) [P53](agentkernel-v2-projects.md#p53) [P54](agentkernel-v2-projects.md#p54) [P55](agentkernel-v2-projects.md#p55) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P59](agentkernel-v2-projects.md#p59) [P61](agentkernel-v2-projects.md#p61) [P62](agentkernel-v2-projects.md#p62) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M03.1 执行图 | 顺序、依赖、并行、动态分裂与汇集，父子和跨任务依赖分开。 | 循环在提交前整体拒绝。必要孙任务未完时祖先不能提前成功。 |
| M03.2 汇总 | 全部、任一、指定数量、收集全部错误、失败即止，定义剩余分支继续或取消。 | 三个分支乱序完成，结果按键归位。达到门槛后迟到结果可查且不二次推进。 |
| M03.3 协作模式 | 主管分工、同级互助、独立复核、路由、转交、轮流发言与有上限的讨论或返工。 | 实现者不能自批。复核驳回只重开受影响步骤，达到预算转人工。 |
| M03.4 运行中编辑 | 增删步骤、暂停、恢复、重试单步、动态子图、计划版本并存、循环终止与补偿。 | 修改计划后旧运行可继续。一个分支失败，已确认的其他成果和副作用不重做。 |

<a id="m04"></a>

## M04 通信、收件箱与请求

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P11](agentkernel-v2-projects.md#p11) [P13](agentkernel-v2-projects.md#p13) [P15](agentkernel-v2-projects.md#p15) [P19](agentkernel-v2-projects.md#p19) [P21](agentkernel-v2-projects.md#p21) [P22](agentkernel-v2-projects.md#p22) [P26](agentkernel-v2-projects.md#p26) [P27](agentkernel-v2-projects.md#p27) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P35](agentkernel-v2-projects.md#p35) [P36](agentkernel-v2-projects.md#p36) [P37](agentkernel-v2-projects.md#p37) [P42](agentkernel-v2-projects.md#p42) [P45](agentkernel-v2-projects.md#p45) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P49](agentkernel-v2-projects.md#p49) [P51](agentkernel-v2-projects.md#p51) [P53](agentkernel-v2-projects.md#p53) [P54](agentkernel-v2-projects.md#p54) [P58](agentkernel-v2-projects.md#p58) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60) [P62](agentkernel-v2-projects.md#p62) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M04.1 寻址 | 给成员、任务、尝试、角色、主题、项目或组发消息，支持私信、抄送、群发、订阅和优先级。 | 按投递时快照固定收件人，重复事件不扩散到新成员。默认排除发送者和其他团队。 |
| M04.2 交互 | 区分单向通知、请求答复、进度、汇报、升级与转交。支持串联追问、超时、撤回、恢复等待。 | 同文不同 ID 的两个问题倒序回答，分别解除对应等待。进度和聊天不充当答复。 |
| M04.3 收件箱 | 未读、预览、分页、批取、确认、已读、重放、搜索、滞留和异常消息隔离。 | 预览无副作用。重复取件不会重复执行业务，毒消息不阻塞其他收件人。 |
| M04.4 证据 | 分别记录已保存、已排队、已送达、已读、已接单、已有结果和结果已通知。 | 某层无证据就保持未知。传输成功、进程空闲、终端回显都不能生成成果。 |

<a id="m05"></a>

## M05 投递、订阅与唤醒

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P13](agentkernel-v2-projects.md#p13) [P17](agentkernel-v2-projects.md#p17) [P18](agentkernel-v2-projects.md#p18) [P20](agentkernel-v2-projects.md#p20) [P27](agentkernel-v2-projects.md#p27) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P34](agentkernel-v2-projects.md#p34) [P36](agentkernel-v2-projects.md#p36) [P37](agentkernel-v2-projects.md#p37) [P43](agentkernel-v2-projects.md#p43) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P48](agentkernel-v2-projects.md#p48) [P49](agentkernel-v2-projects.md#p49) [P59](agentkernel-v2-projects.md#p59) [P61](agentkernel-v2-projects.md#p61) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M05.1 投递方式 | 按能力选择追加、排队、唤醒、拒绝或经授权中断。支持队列编辑、撤销、立即发与明确的覆盖策略。 | 追加遭拒仍保留旧人工输入。平台未授权时绝不中断，报告实际路线。 |
| M05.2 顺序 | 同一有序通道串行，不同对象并发。约束优先级、批量、背压、超时和离线保留。 | 慢接收者不堵塞其他通道。队列满可见且可恢复，不能静默覆盖。 |
| M05.3 订阅 | 一次性与持续订阅、终态过滤、子树结算、结果合批、提醒合并和防止通知循环。 | 双方互订只收到应有消息。两份结果合并一次唤醒，真实问题不被吞。 |
| M05.4 补送 | 持久意图，核对下游查询及幂等期限，通知失败只补通知。 | 收件后断线不重复执行，键过期仍查不到时显示人工核对入口。 |

<a id="m06"></a>

## M06 人工干预、审批与交接

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P07](agentkernel-v2-projects.md#p07) [P09](agentkernel-v2-projects.md#p09) [P15](agentkernel-v2-projects.md#p15) [P39](agentkernel-v2-projects.md#p39) [P42](agentkernel-v2-projects.md#p42) [P45](agentkernel-v2-projects.md#p45) [P47](agentkernel-v2-projects.md#p47) [P51](agentkernel-v2-projects.md#p51) [P53](agentkernel-v2-projects.md#p53) [P55](agentkernel-v2-projects.md#p55) [P60](agentkernel-v2-projects.md#p60)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M06.1 提问 | 可选项、自由回答、原因、链接、期限、提醒、撤销，角色或具名定向。 | 人已回答时撤销排队提醒。重复相同答复幂等，不同答复冲突可见。 |
| M06.2 审批 | 工具权限、决策关卡、独立验收、允许、拒绝、超时和升级，保留操作人和依据。 | 授权绑定原调用和尝试，子 Agent 不能代人同意。重启后仍待合法决定。 |
| M06.3 接管 | 暂停自动派发，人工接手、补充指令、移交新负责人或改派，区分工作转交与咨询。 | 在动作认领前后分别交接，已执行动作不会再发，旧控制令牌失效。 |
| M06.4 并发 | 审批仅阻塞相关操作。等待用户时主管仍能响应，按资源实际归还情况继续其他任务。 | 单个成员遇审批，其他成员仍完成。相同成员的有序后续任务不超车。 |

<a id="m07"></a>

## M07 持久化与恢复

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P10](agentkernel-v2-projects.md#p10) [P13](agentkernel-v2-projects.md#p13) [P14](agentkernel-v2-projects.md#p14) [P16](agentkernel-v2-projects.md#p16) [P27](agentkernel-v2-projects.md#p27) [P29](agentkernel-v2-projects.md#p29) [P37](agentkernel-v2-projects.md#p37) [P38](agentkernel-v2-projects.md#p38) [P40](agentkernel-v2-projects.md#p40) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P46](agentkernel-v2-projects.md#p46) [P50](agentkernel-v2-projects.md#p50) [P51](agentkernel-v2-projects.md#p51) [P52](agentkernel-v2-projects.md#p52) [P53](agentkernel-v2-projects.md#p53) [P57](agentkernel-v2-projects.md#p57) [P58](agentkernel-v2-projects.md#p58) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M07.1 驱动 | 内存、SQLite、本身已有事务的宿主、PostgreSQL 参考接入。单库内原子提交事件、版本、状态、许可和待执行动作。 | 竞争最后名额时只提交一份。内存模式明确不承诺重启恢复。 |
| M07.2 执行 | 认领、租约、续租、过期核对、退避、重试上限、死信、人工重放，提交后才调用外部。 | 在认领、发送、接收、回执各点退出，恢复能区分没发、已发与无法判断。 |
| M07.3 恢复 | 快照、增量事件、检查点、从游标补读、重启扫描、回放、状态修复与停止屏障。 | 已完成不重跑，已停止不被唤醒，待答复与待通知可恢复。只读回放零外发。 |
| M07.4 运维 | 多进程冲突重读，数据版本迁移、导出导入、备份、回退、保留期、压缩与清理。 | 升级失败可回到先前读写版本。压缩后保留未结任务、去重窗口、关联和审计。 |

<a id="m08"></a>

## M08 调度、容量与配额

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P19](agentkernel-v2-projects.md#p19) [P25](agentkernel-v2-projects.md#p25) [P28](agentkernel-v2-projects.md#p28) [P30](agentkernel-v2-projects.md#p30) [P32](agentkernel-v2-projects.md#p32) [P34](agentkernel-v2-projects.md#p34) [P36](agentkernel-v2-projects.md#p36) [P38](agentkernel-v2-projects.md#p38) [P39](agentkernel-v2-projects.md#p39) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P48](agentkernel-v2-projects.md#p48) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P62](agentkernel-v2-projects.md#p62)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M08.1 排序 | FIFO、优先级、截止时间、等待加权、按父任务和租户公平轮转、手动插队。 | 两个名额给两组各一份。持续新组不能越过老组，手动工作计入真实容量。 |
| M08.2 约束 | 全局、组织、项目、会话、账号、模型、工作流、步骤池、执行节点和资源标签并发限额取交集。 | 任一维度耗尽即阻塞并展示具体原因，跨进程不能多领最后一位。 |
| M08.3 费用与速率 | 启动速率、请求和 token 预算、成本上限、上下文和轮数限制、限流回退、冷却及预留结算。 | 计费延迟时区分预估和实测，无法估计按明示策略处理。额度耗尽不会静默换账号。 |
| M08.4 动态调整 | 采集宿主容量、繁忙与压力，支持缩容、恢复、暂停、调度预览、队列上限和超时。 | 容量从 3 降至 1 不误杀既有任务，升回后不漏派。预览与实际选择能逐项解释。 |

<a id="m09"></a>

## M09 资源和执行生命周期

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P09](agentkernel-v2-projects.md#p09) [P12](agentkernel-v2-projects.md#p12) [P16](agentkernel-v2-projects.md#p16) [P21](agentkernel-v2-projects.md#p21) [P22](agentkernel-v2-projects.md#p22) [P27](agentkernel-v2-projects.md#p27) [P28](agentkernel-v2-projects.md#p28) [P33](agentkernel-v2-projects.md#p33) [P34](agentkernel-v2-projects.md#p34) [P35](agentkernel-v2-projects.md#p35) [P44](agentkernel-v2-projects.md#p44) [P49](agentkernel-v2-projects.md#p49) [P56](agentkernel-v2-projects.md#p56) [P60](agentkernel-v2-projects.md#p60) [P61](agentkernel-v2-projects.md#p61)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M09.1 分开记账 | 分别跟踪活跃轮次、驻留进程、文件占用、工作区、构建资源和远端执行权。 | 单槽父任务交还轮次后子任务可运行。驻留进程仍占其真实资源。 |
| M09.2 进程 | 启动预留、连接、复用、探活、挂起、重新附着、休眠、保留、释放、归档与销毁。 | 结算、会话休眠、进程已死可独立查询。断线或 PID 复用不能错误释放。 |
| M09.3 争用 | 独占与共享锁、原子多资源获取、租约和冲突提示，识别递归抢锁和循环等待。 | 两个任务反向申请资源不会各占一半永久等待。软预约不能冒充强制隔离。 |
| M09.4 中断 | 软取消、确认停止、超时升级、级联、仅停止当前轮或整棵树、保留输出。 | 旧释放不扣新许可。停止未确认时不启动替代写入者，晚到结果留痕。 |

<a id="m10"></a>

## M10 运行时适配与执行协议

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P07](agentkernel-v2-projects.md#p07) [P11](agentkernel-v2-projects.md#p11) [P15](agentkernel-v2-projects.md#p15) [P17](agentkernel-v2-projects.md#p17) [P18](agentkernel-v2-projects.md#p18) [P20](agentkernel-v2-projects.md#p20) [P22](agentkernel-v2-projects.md#p22) [P24](agentkernel-v2-projects.md#p24) [P25](agentkernel-v2-projects.md#p25) [P28](agentkernel-v2-projects.md#p28) [P33](agentkernel-v2-projects.md#p33) [P34](agentkernel-v2-projects.md#p34) [P36](agentkernel-v2-projects.md#p36) [P37](agentkernel-v2-projects.md#p37) [P38](agentkernel-v2-projects.md#p38) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P41](agentkernel-v2-projects.md#p41) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P48](agentkernel-v2-projects.md#p48) [P50](agentkernel-v2-projects.md#p50) [P55](agentkernel-v2-projects.md#p55) [P58](agentkernel-v2-projects.md#p58)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M10.1 能力协商 | 注册与发现、版本、可用模型、工具、会话范围、输入方式、回执强度、恢复与取消能力。 | 对未支持能力明确拒绝或按允许策略降级，禁止猜测成功。旧客户端也能陈述限制。 |
| M10.2 执行 | 统一启动、续办、流事件、工具、用量、审批、显式结果、取消、状态查证和关闭。 | 断流重连不重复工具调用。切模型前遇未决权限要拒绝或显式解除。 |
| M10.3 适配器 | 函数、已有会话、Codex、Claude Code、OpenCode、Gemini CLI、Pi、通用进程和终端，每种有独立能力表。 | 每个适配器均以真实入口运行适用契约，弱通道缺少结果时只能报未知。只查版本不合格。 |
| M10.4 开放协议 | MCP 工具与资源、ACP 会话、A2A 远端任务、CLI/JSON 和回调接入。 | 请求、上下文、执行和消息编号往返可追溯。协议断开后不从头再跑。 |

<a id="m11"></a>

## M11 工作区、文件与交付物

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P12](agentkernel-v2-projects.md#p12) [P13](agentkernel-v2-projects.md#p13) [P16](agentkernel-v2-projects.md#p16) [P17](agentkernel-v2-projects.md#p17) [P18](agentkernel-v2-projects.md#p18) [P31](agentkernel-v2-projects.md#p31) [P33](agentkernel-v2-projects.md#p33) [P34](agentkernel-v2-projects.md#p34) [P35](agentkernel-v2-projects.md#p35) [P41](agentkernel-v2-projects.md#p41) [P49](agentkernel-v2-projects.md#p49) [P59](agentkernel-v2-projects.md#p59)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M11.1 隔离 | 共享目录、Git 分支和 worktree、克隆、沙箱、初始化与清理钩子、工作区谱系与归档恢复。 | 创建中途失败可安全重试。同路径重建后旧任务不会删除新目录，未保存改动默认保留。 |
| M11.2 冲突 | 文件预约、路径范围、读写冲突、过期续订、显式覆盖、并行版本比较。 | 两名作者改同路径可预警、串行或隔离，不能无声覆盖。记录实际采用的策略。 |
| M11.3 产物 | 提交、差异、测试结果、日志、附件、引用权限、版本、有效期和来源链。 | 审查意见绑定具体版本。补丁改变后旧批准不能批准新补丁，过期引用可诊断。 |
| M11.4 集成 | 准备、评审、返工、选择候选、应用、冲突解决、合并预览、回滚与工作区回收。 | 两个候选只纳入选中版本。冲突保留工作区及证据。外部写入需要独立显式授权。 |

<a id="m12"></a>

## M12 跨主机、分布式与沙箱

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P06](agentkernel-v2-projects.md#p06) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P13](agentkernel-v2-projects.md#p13) [P19](agentkernel-v2-projects.md#p19) [P34](agentkernel-v2-projects.md#p34) [P38](agentkernel-v2-projects.md#p38) [P46](agentkernel-v2-projects.md#p46) [P50](agentkernel-v2-projects.md#p50)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M12.1 节点 | 注册、可信配对、能力发现、心跳、在线范围、标签、亲和性及显式指定机器或环境。 | 目标离线返回等待或失败，不改派未授权主机。重装同名主机不能继承旧权。 |
| M12.2 派发 | 本地、SSH、已配对主机、容器或沙箱后端，映射远端项目、会话和任务，支持反向消息。 | 跨机启动成功后本地断线，按原键找回任务。远端列表不完整不能推断进程已死。 |
| M12.3 接管 | 跨机交接、导出导入、恢复会话、切换执行后端、分区后的对账与重新附着。 | 导入确认丢失，两端同时恢复也只有一个写入者。无法证明时冻结写入。 |
| M12.4 约束 | 工具、目录、网络、凭据和资源限制取应用与执行环境的交集，资源按尝试清理。 | 禁用命令或无能力强制隔离时安全失败。测试不向远端传完整宿主环境或私密正文。 |

<a id="m13"></a>

## M13 持久工作流与自动化

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P08](agentkernel-v2-projects.md#p08) [P14](agentkernel-v2-projects.md#p14) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P52](agentkernel-v2-projects.md#p52) [P53](agentkernel-v2-projects.md#p53) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M13.1 定义 | 具名步骤、类型输入输出、代码与 Agent 混排、分支、子流程、版本、共享状态、每轮屏障和恢复令牌。 | 同轮写入可配置在下一轮可见。旧定义仍可恢复，输入错误在外部动作前失败。 |
| M13.2 等待 | 信号、定时器、人工决定、外部条件、结果 schema、安静期、步骤超时及暂停续办。 | 信号先到也可消费一次。轮次结束但缺结构化结果时不能提前通过。 |
| M13.3 触发 | 手动、间隔、时区日程、心跳、Webhook、工单、PR、评论、聊天事件，支持错过策略与去重。 | 同一投递重试只触发一次。心跳续原会话，独立计划开新会话，离线补跑策略可核对。 |
| M13.4 管理 | 启停、预检、试运行、热更新、批量导入、标签、查询、历史和失败补偿。 | 预检失败标跳过，不消耗模型重试。更新定义不会让同一键开启第二份工作。 |

<a id="m14"></a>

## M14 项目、看板与开发流程

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P08](agentkernel-v2-projects.md#p08) [P15](agentkernel-v2-projects.md#p15) [P26](agentkernel-v2-projects.md#p26) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P44](agentkernel-v2-projects.md#p44) [P51](agentkernel-v2-projects.md#p51)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M14.1 任务管理 | 项目、目标、任务板、列、依赖、负责人、优先级、团队、批次、标签、评论、里程碑和阻塞原因。 | 移动卡片同步状态，不能跳过依赖或审批。多人同时领取只生成一次派工。 |
| M14.2 工单 | 接收分派、按工单接续会话、评论增量、状态回写、撤单与恢复，同步外部身份。 | 执行时新增评论不会被旧结果吞掉。外部关闭后停止继续派发。 |
| M14.3 研发流程 | 需求分解、并行开发、自动检查、独立评审、返工和 PR 监听。 | 新提交到达后旧检查通过不得触发合并。评审退回不重做已确认的无关分支。 |
| M14.4 外部集成 | GitHub 及通用工单接口、聊天线程、通知与双向回调，读取和写入不同权限。 | 同一消息多入口到达按来源去重。失败可补送，写入不反向触发无限循环。 |

<a id="m15"></a>

## M15 上下文、共享状态与记忆

对照 [P01](agentkernel-v2-projects.md#p01) [P03](agentkernel-v2-projects.md#p03) [P14](agentkernel-v2-projects.md#p14) [P17](agentkernel-v2-projects.md#p17) [P21](agentkernel-v2-projects.md#p21) [P24](agentkernel-v2-projects.md#p24) [P40](agentkernel-v2-projects.md#p40) [P52](agentkernel-v2-projects.md#p52) [P54](agentkernel-v2-projects.md#p54) [P55](agentkernel-v2-projects.md#p55) [P56](agentkernel-v2-projects.md#p56) [P61](agentkernel-v2-projects.md#p61) [P62](agentkernel-v2-projects.md#p62)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M15.1 输入 | 任务说明、角色、约束、选定前置输出、共享文件和独立上下文，支持继续或开新会话。 | 给独立审查者只传指定版本、需求和测试，隐藏其他任务和私信。 |
| M15.2 历史 | 结构化交接、上下文预算、截断、压缩、检查点、会话分叉、历史回退与来源引用。 | 压缩或回退后仍可核对未答问题和待发消息。旧历史不再作为当前结果。 |
| M15.3 共享 | 按用户、团队、项目及运行隔离键值状态、工件引用、记忆读写、检索接口与并发合并规则。 | 并发写同键按版本冲突或预设合并，未授权跨项目读取失败且可审计。 |
| M15.4 成果归集 | 流式增量、状态摘要、部分交付、结构化输出验证、退回补正和跨分支汇总。 | 乱序与重复增量不会覆盖已验收版本。单个结果格式错误仅要求对应分支补交。 |

<a id="m16"></a>

## M16 终端、编辑器、桌面与多端界面

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P07](agentkernel-v2-projects.md#p07) [P12](agentkernel-v2-projects.md#p12) [P18](agentkernel-v2-projects.md#p18) [P19](agentkernel-v2-projects.md#p19) [P20](agentkernel-v2-projects.md#p20) [P21](agentkernel-v2-projects.md#p21) [P22](agentkernel-v2-projects.md#p22) [P23](agentkernel-v2-projects.md#p23) [P24](agentkernel-v2-projects.md#p24) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P27](agentkernel-v2-projects.md#p27) [P33](agentkernel-v2-projects.md#p33) [P35](agentkernel-v2-projects.md#p35) [P60](agentkernel-v2-projects.md#p60)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M16.1 工作台 | 可嵌入任务树、看板、线程、队列、分屏、进度、依赖、结果差异与工作区切换，附可操作参考界面。 | 用户在参考界面完成派发、查看阻塞、审批、取消、重试、查看差异和交接。仅有事件字段不通过。 |
| M16.2 终端 | CLI、结构化输出、tmux 或 PTY 窗格、输入、附着、保持或释放、历史与定位。 | 窗格重建后先核实身份，输入回显不能充当结果，释放后仍可读已归档记录。 |
| M16.3 多端 | 桌面或编辑器面板、移动端响应式视图、跨设备接续、断线补读、后台可见性和已读同步。 | 两个客户端同时操作同一审批只有一份有效结果。历史截断后重建视图，不复活旧任务。 |
| M16.4 提醒 | 跨端提醒、未读、静音、优先级、限流、深链、批次和操作回执。 | 被静音的提醒不丢任务，重开页面可定位到正确工作区与尝试，链接不能扩大权限。 |

<a id="m17"></a>

## M17 权限、策略与扩展

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P15](agentkernel-v2-projects.md#p15) [P19](agentkernel-v2-projects.md#p19) [P24](agentkernel-v2-projects.md#p24) [P58](agentkernel-v2-projects.md#p58)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M17.1 隔离 | 绑定租户、项目、团队、成员与经过验证的调用方，限定主体能看、能发、能改、能审批的对象。 | 伪造正文、跨域标识和越权旧持有者全部被拒，查询或日志不能侧漏私有对象。 |
| M17.2 权限 | 委派权限只收窄，按工具、路径和操作检查，支持只读、人工确认、策略钩子和动态撤权。 | 排队后撤权，在外部调用前再次校验。插件停用后旧令牌不能再产生动作。 |
| M17.3 扩展 | 插件注册、工具分组、模板、技能、生命周期钩子、版本协商、执行前阻止和事后观察。 | 前置策略拒绝不自动重试。事后观察器出错不撤销已提交结果，重复注册无重复工具。 |
| M17.4 隐私 | 正文与元数据分离、引用取用、凭据留在原环境、审计、清理和导出。 | 使用假敏感值扫描日志及证据包，越权读取与未脱敏命中为零，过期对象无法再取回。 |

<a id="m18"></a>

## M18 观测、诊断、运维与成本

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P06](agentkernel-v2-projects.md#p06) [P23](agentkernel-v2-projects.md#p23) [P32](agentkernel-v2-projects.md#p32) [P48](agentkernel-v2-projects.md#p48)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M18.1 解释 | 查询状态、决策原因、被跳过候选、等待链、容量来源、下次重试与可执行的恢复建议。 | 同一阻塞在界面、CLI、SDK 解释一致。只读诊断不消费邮件或改变已读状态。 |
| M18.2 追踪 | 事件时间线、关联 ID、跨组件追踪、指标、订阅、结构化日志、离线回放和失败导出。 | 用脱敏记录恢复一次决策，输出相同动作和原因，实际调用执行器次数为零。 |
| M18.3 用量 | 排队与运行延迟、成功、取消、未知、重派、模型用量、额度及费用台账。 | 状态分母可核对，缓存命中、估算、缺失值分列。重复回执不重复记账。 |
| M18.4 运维 | 健康、滞留告警、队列检查、暂停排空、人工复核、受控重放、版本与兼容性诊断。 | 停机时不接新活，重启后可定位所有未决动作。操作员可查清卡住原因并安全续办。 |

<a id="m19"></a>

## M19 平台嵌入与兼容适配

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M19.1 Paseo | 发布候选插件接真实 daemon、会话、工具注册、工作流、事件和回执。 | 实现、复核、返工、停止与重启通过，复用平台身份和存储能力，能关闭插件退回原路径。 |
| M19.2 T3 Code | 在事件投影、委派调度和完成投递处提供最小集成补丁，复用 Effect、事务和执行器。 | 只读比较无外发，再分别切换一个决策，执行者始终唯一，停用后存量任务可结算。 |
| M19.3 Orca | 接 Run、Task、Dispatch、信箱、问题、原生聊天、终端与远端 worker，保持原指令兼容。 | 派单、回答、重试和释放均走真实宿主路径，旧派发不能覆盖新派发。 |
| M19.4 迁移 | 按能力启用，历史导入、只读比较、差异解释、按工作域切换、排空回退与升级说明。 | 三个宿主各演练一次混合版本和失败回滚，既有工作不丢失，业务专用判断不进入核心。 |

<a id="m20"></a>

## M20 跨语言与发行

来自直接安装、多语言接入与现有包兼容的产品目标。其他语言必须声明支持范围。

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M20.1 分发 | npm 包及可选入口，最小示例、类型、版本兼容表、迁移指南、变更记录和可重复安装。 | 在仓库外安装打包文件，核对公开导出、依赖与许可。公开安装要有真实发布记录。 |
| M20.2 Python | 原生 Python 协作入口复用既有调度器，可安装 wheel，异步取消、恢复与事件和 JS 对齐。 | 纯 Python 项目无需安装 Node，跨语言回放共享用例逐项比较状态和外部动作。 |
| M20.3 其他宿主 | 语言无关的版本化事件协议、Go 与 Rust 嵌入示例、Swift 客户端示例和一致性用例。 | 每种示例从独立消费项目发起工作、处理问题和取得结果，标明本地绑定或客户端的实际依赖。 |
| M20.4 采用 | 中英文快速开始、真实迁移补丁、故障手册、集成成本清单、兼容窗口和弃用政策。 | 新项目与三个成熟项目均能复现对照。上游合并、实际安装、二次使用分别记录。 |

<a id="hosts"></a>

## 三家平台专项用例

这里的源码入口随提交固定。每一行是要在 AgentKernel 上复现或改进的行为，不能据此声称上游正在发生故障。先从原生路径得到基线，再切换选定职责。平台特有的行为需要在该平台真实运行，其他平台独有的能力还要在各自适配器或通用包中交付。不能用脚本假装平台执行。

### T3 Code · [6253b6a6](https://github.com/pingdotgg/t3code/tree/6253b6a679585c9931a616c56bdec67407a66060)

| 用例 | 模块 M | 上游入口与复用 | 需要看见的结果 |
|---|---|---|---|
| HT01 | 02 10 17 | [委派权限](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/docs/user/subagents.md#L5-L24) | 平台子任务可控，供应商内部孩子按实际权限只读。验证父级停止、归档、权限继承和跨机器可见性。 |
| HT02 | 08 09 | [放行与限额](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/apps/server/src/orchestration-v2/DelegateLaunches.ts#L659-L733) | 映射账号和启动许可。父组交错、额度回退、等待与恢复时逐步对照选择及占用。 |
| HT03 | 07 19 | [事务与外部动作](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/docs/internals/01_architecture.md#L30-L51) | 沿用 EventSink 和 EffectWorker。在提交前后分别退出，不能双写或发起第二个外部动作。 |
| HT04 | 04 05 | [报告合并](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/apps/server/src/orchestration-v2/Orchestrator.ts#L18675-L18766) | 在 planDelegatedCompletionDelivery 旁比较。多份结果同时返回，父线程忙、暂停或已读分别断言。 |
| HT05 | 05 07 | [重启复查](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/apps/server/src/orchestration-v2/Orchestrator.ts#L21842-L21924) | 未读指令和子任务结果并存，重启复核原记录，已处理项不再唤醒。 |
| HT06 | 05 06 | [撤销提醒](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/apps/server/src/orchestration-v2/DelegatedTaskQuestionReactor.ts#L71-L100) | 人先答复子任务，取消父队列里旧请求对应的唤醒，其他提醒不受影响。 |
| HT07 | 02 12 | [远端派发](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/apps/server/src/peer/RemoteDelegation.ts#L377-L465) | 远端已启动而本地未保存便断线，复用请求键核对，禁止双启动。 |
| HT08 | 11 12 | [跨机迁移](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/apps/server/src/peer/handoff/ThreadHandoff.ts#L1066-L1104) | 导入确认丢失重新连接，两端不同时获得写权限。 |
| HT09 | 02 15 | [原生归属](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/apps/server/src/orchestration-v2/NativeChildWorkQuery.ts#L39-L109) | 回滚并换会话，不把旧会话中的子工作归给新尝试。 |
| HT10 | 13 14 | [外部检查](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/apps/server/src/orchestration-v2/PullRequestWatchReactor.ts#L953-L976) | PR 向前推进一个提交，先前通过的检查不能解锁新版本。 |
| HT11 | 13 17 | [重复触发](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/apps/server/src/scheduledTasks/webhookRoute.ts#L94-L138) | 宿主验明事件来源后交给内核，同一来源重试一次只产生一个启动意图。 |
| HT12 | 03 08 13 | [持久工作流](https://github.com/pingdotgg/t3code/blob/6253b6a679585c9931a616c56bdec67407a66060/docs/user/workflows.md#L41-L98) | 保留 Labs 脚本。验证结果格式、静默等待、同池嵌套、运行版本、日程及人工信号。 |

### Orca · [e3e8f976](https://github.com/stablyai/orca/tree/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d)

| 用例 | 模块 M | 上游入口与复用 | 需要看见的结果 |
|---|---|---|---|
| HO01 | 02 03 19 | [任务权属](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L30-L85) | Run 只作范围和信箱，Task 对应工作，Dispatch 对应尝试。旧派发不得结算新任务。 |
| HO02 | 09 16 | [终端复用](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L87-L99) | 完成、保活、同终端再派、释放后读取输出和失败重试分开检查。 |
| HO03 | 07 09 | [进程证据](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L215-L227) | 区分已结算、会话休眠和进程确已销毁。超时既不销毁也不证明完成。 |
| HO04 | 04 10 | [聊天回执](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/src/shared/agent-conversations/agent-conversation-contracts.ts#L127-L144) | 按 requestId 识别独立轮和共享轮。共享轮结束不代表两个人各自拿到了要求的结果。 |
| HO05 | 04 05 | [信箱与群组](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L146-L154) | 只读预览不消耗，同批重放不重复唤醒，群发范围遵守原 Run 和工作树规则。 |
| HO06 | 04 06 | [问题与决策](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L164-L194) | 保留异步提问、恢复等待和阻塞关卡，重复回答幂等，冲突有明确原因。 |
| HO07 | 06 17 | [审批竞争](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L102-L111) | 人工拒绝与获准协调者的允许同时到达，首个合法决定生效，默认无代批权限。 |
| HO08 | 09 11 | [工作区实例](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/src/shared/worktree/lineage-types.ts#L38-L78) | 相同路径删除重建后，按主机和实例 ID 检查，旧任务无权清理新目录。 |
| HO09 | 08 12 | [远端选址](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/src/cli/skills/guides/orchestration/references/placement-and-remote.md#L83-L136) | 指定电脑离线时不默默转本机。远端仓库映射和后续按派发 ID 路由均核验。 |
| HO10 | 09 16 | [恢复终端](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/model/session-restore.mdx#L31-L47) | 窗口崩溃重新附着与整机重启恢复历史分测。看到历史输出不能推断进程存活。 |
| HO11 | 08 13 | [自动化预检](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/automations.mdx#L44-L58) | 预检失败或超时记跳过，不启动客户端，不消耗任务重试。 |
| HO12 | 17 19 | [插件策略](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/src/main/plugins/hooks/plugin-hook-dispatch.ts#L31-L69) | 沿用前置和后置钩子。前置拒绝不重试，后置观察异常不重复执行。 |

### Paseo · [45e16b0b](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c)

| 用例 | 模块 M | 上游入口与复用 | 需要看见的结果 |
|---|---|---|---|
| HP01 | 02 10 11 | [会话与委派](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/orchestration.md#L46-L80) | 真实会话用画像选执行端，读任务可共享目录，编辑隔离，审查者读取指定版本。 |
| HP02 | 04 05 | [投递模式](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/orchestration.md#L82-L103) | 分别走追加、排队和显式中断。核对实际路线、同轮并入、被中断后待发输入的状态。 |
| HP03 | 03 05 09 | [完成与防环](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/docs/agent-lifecycle.md#L7-L23) | 等待必要后代结算，互订不会因纯通知反复唤醒，取消必须取得停止证据。 |
| HP04 | 05 07 | [重启对账](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/agent-messages/delivery.ts#L1658-L1679) | 比较原生重新排队和待核对策略。读取历史失败时同时报告重复、漏送与未知时长。 |
| HP05 | 03 13 | [工作流校验](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/workflows/src/internal/engine.ts#L1537-L1549) | 复用运行和执行标识。过期尝试回传不能推进新步骤，不并行运行两套重试。 |
| HP06 | 07 16 | [多端补读](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/client/src/index.ts#L794-L821) | 复用订阅和 refetch。手机离线错过两份结果后补齐，历史回退也能纠正原视图。 |
| HP07 | 12 17 | [主机与权限](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/server/connected-hosts.md#L61-L102) | 沿用已配对主机与远端订阅。重装或撤权后旧任务不得改投新身份。 |
| HP08 | 11 17 | [归档保护](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/plugin/src/server/lifecycle.ts#L153-L162) | 在归档前钩子提示未交付子任务的影响。预览不能修改工作树。 |
| HP09 | 06 10 | [切换模型](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/client/src/index.ts#L739-L747) | 待审批时拒绝直接切换。交接后原审批不随会话迁移，普通消息不能代答。 |
| HP10 | 13 14 | [外部续办](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/hub/concepts.md#L27-L40) | 按工单或聊天线程复用会话，同一会话的两项请求保留各自结果。 |
| HP11 | 08 13 | [计划与心跳](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/schedules.md#L9-L24) | 区分新建会话和唤醒旧会话。心跳和迟到结果同到时不会重复派工。 |
| HP12 | 05 16 | [提醒与静音](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/reference/plugins.md#L1438-L1458) | 分别显示受理、抑制、限流和去重。静音后未读任务仍可查。 |

另将 [Paseo 原生子任务权限](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/orchestration.md#L140-L151) 并入 M02.3，将 [Orca 主机列表的可见范围](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/reference.mdx#L254-L272) 并入 M12.2。三家均单列支持、只读、需宿主配合、当前无法完成四种能力，禁止以伪造回执填补能力缺口。
