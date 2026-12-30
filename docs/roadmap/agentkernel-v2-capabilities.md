# AgentKernel v2 能力与平台验收

[G0 结论与入口总账](../architecture/coordination/coverage/README.md) · [基线与环境](../architecture/coordination/evidence/baselines.md) · [成本与判分](../architecture/coordination/evidence/comparisons.md)

[总计划与里程碑](prd-agentkernel-v2.md) · [能力与平台验收](agentkernel-v2-capabilities.md) · [63 项来源与复用](agentkernel-v2-projects.md) · [验证与发布门槛](test-spec-agentkernel-v2.md)

**最低交付范围。** 保留原 20 个模块的 80 条和 36 个平台场景，新增每模块一条、每家五个场景，合计 100 条功能要求、51 条平台专项场景。G0-01 另增 32 条平台变体及其余 60 项的 162 条独立行为。G0-02 再追加 [224 条入口行为](../architecture/coordination/coverage/reverse.md)和三家原生目录子断言，全部必验。G0-03 新增[完整调度接管 K01 至 K08](#takeover)。G0-04 按[源码复用清单](../architecture/coordination/reuse.md#origins)选择实现来源。不因上游缺少能力、内部函数未导出或许可不适用免除验收。所有要求均为拟交付，尚未按此标准验收。每条至少有一个正例和一个反例。右栏只列最易误判的一项，不能替代左栏的其他行为。新增能力继续编号，保留来源，不以这张初表代替完整清点。

模块号后的小数点表示稳定的需求编号。G 表示该模块的主要交付节点。各阶段只验该次实际交付的分支。G1R 先验最小持久路径，G2a 验 Paseo 宿主契约，G2 验该路径的真实协作。通用通信、恢复和权限到 G3 补齐，执行端适配到 G5 补齐。G2 和 G3 可从 G2a 并行。G6a 是按家提前的只读预检，G6b 验 L1，G6c 逐家验 L2，G6 三家汇合。具体依赖及[权威状态约定](prd-agentkernel-v2.md#contract)以主案为准。跨阶段功能按总计划在 G8 逐项结清。其他拟增名表示职责归属，可合并文件或复用现有目录。P 编号链接到[项目复用表](agentkernel-v2-projects.md)，涵盖参考、对照和回归来源，不代表上游对本模块全量支持。

| 模块 | 主要阶段 | 交付位置或复用起点 |
|---|---|---|
| [M01 安装与高级 API](#m01) | G1 | packages/agentkernel、package.json、tests/sdk/types.mts |
| [M02 团队、会话及委派身份](#m02) | G1 | packages/core、docs/architecture/coordination/contract.d.ts |
| [M03 任务图与多 Agent 编排](#m03) | G3 | packages/core/graph.js、拟增 workflow |
| [M04 通信、收件箱与请求](#m04) | G1R、G2a、G2、G3 | packages/core/plan.js、packages/runtime/team.js、拟增 mailbox |
| [M05 投递、订阅与唤醒](#m05) | G1R、G2a、G2、G3 | 本仓问答、Orca 消息排序、Paseo 分组与投递适配 |
| [M06 人工干预、审批与交接](#m06) | G3 | 复用原生审批与 packages/core/plan.js，补版本和交接 |
| [M07 持久化与恢复](#m07) | G1R、G3 | examples/sqlite 单库事务与 Orca 保存点辅助函数。受管效果由最外层提交后发出 |
| [M08 调度、容量与配额](#m08) | G4 | 本仓轮转、T3 压力与池位算法。硬限、终检及写入留宿主 |
| [M09 资源和执行生命周期](#m09) | G1R、G4 | packages/core/plan.js、拟增 resources、沿用原 Scheduler |
| [M10 运行时适配与执行协议](#m10) | G2a、G2、G5 | 拟增 adapters、integrations/paseo、adapters/pi |
| [M11 工作区、文件与交付物](#m11) | G5 | 拟增 workspace、artifacts、examples/worktrees |
| [M12 跨主机、分布式与沙箱](#m12) | G5 | 拟增 placement、remote、examples/opensandbox |
| [M13 持久工作流与自动化](#m13) | G5 | 可选 Paseo 定义导入与路由，复用宿主时钟和 examples/automation |
| [M14 项目、看板与开发流程](#m14) | G5 | 拟增 integrations、examples/board、examples/review |
| [M15 上下文、共享状态与记忆](#m15) | G5 | 拟增 context、artifacts、workflow |
| [M16 终端、编辑器、桌面与多端界面](#m16) | G6 宿主、G7 通用组件 | 拟增 views、examples/console、examples/editor、examples/terminal |
| [M17 权限、策略与扩展](#m17) | G1R、G2a、G2、G3 | 拟增 policy、extensions、宿主适配器 |
| [M18 观测、诊断、运维与成本](#m18) | G1R、G3 | 拟增 inspect、telemetry、docs/architecture/coordination |
| [M19 平台嵌入与兼容适配](#m19) | G6a、G6b、G6c、G6 | 拟增 integrations/paseo、integrations/t3code、integrations/orca |
| [M20 跨语言与发行](#m20) | G7 | bindings/python、packages/agentkernel、拟增 bindings、docs、发布工作流 |

<a id="m01"></a>

## M01 安装与高级 API

对照 [P01](agentkernel-v2-projects.md#p01) [P03](agentkernel-v2-projects.md#p03) [P45](agentkernel-v2-projects.md#p45) [P48](agentkernel-v2-projects.md#p48) [P51](agentkernel-v2-projects.md#p51) [P57](agentkernel-v2-projects.md#p57)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M01.1 开箱 | 从普通同步或异步函数、已有会话或适配器注册角色。默认单进程、无密钥，按需开启持久化。 | 新目录只安装产物，JS 与 TS 各跑通二角色协作。无可选驱动也能导入。 |
| M01.2 提交 | 单项、批量、幂等提交、可查询句柄、类型化结果和错误，支持流式进度。 | 首次提交成功但句柄未返回即退出，重开后以原键和相同载荷取回同一任务，换载荷报冲突。断开监听后仍能按 ID 取结果。 |
| M01.3 组合 | 提供串行、并行、按名汇总、限流遍历、重试、超时、取消、恢复的简写。 | 同一例程用简写和显式事件运行，外部动作、原因与结果一致。 |
| M01.4 兼容 | 保留 Scheduler、createTeam、plan 老入口。提供从内存到持久化、从只读到托管的迁移说明。 | 原有示例不改调用即可运行。平台只替换一个决定时无需构造全图。切换存储不要求重写业务步骤。 |
| M01.5 句柄语义 | 提交接受、等待中断、业务失败、证据不足、停止请求和清理状态分开返回。普通对象按业务值处理。 | 两个观察者之一离开，另一方仍取到原成果。普通返回对象含 kind 字段也不触发命令。 |

<a id="m02"></a>

## M02 团队、会话及委派身份

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P12](agentkernel-v2-projects.md#p12) [P13](agentkernel-v2-projects.md#p13) [P14](agentkernel-v2-projects.md#p14) [P15](agentkernel-v2-projects.md#p15) [P16](agentkernel-v2-projects.md#p16) [P17](agentkernel-v2-projects.md#p17) [P18](agentkernel-v2-projects.md#p18) [P19](agentkernel-v2-projects.md#p19) [P21](agentkernel-v2-projects.md#p21) [P22](agentkernel-v2-projects.md#p22) [P23](agentkernel-v2-projects.md#p23) [P24](agentkernel-v2-projects.md#p24) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P27](agentkernel-v2-projects.md#p27) [P28](agentkernel-v2-projects.md#p28) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P34](agentkernel-v2-projects.md#p34) [P35](agentkernel-v2-projects.md#p35) [P36](agentkernel-v2-projects.md#p36) [P37](agentkernel-v2-projects.md#p37) [P38](agentkernel-v2-projects.md#p38) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P49](agentkernel-v2-projects.md#p49) [P50](agentkernel-v2-projects.md#p50) [P51](agentkernel-v2-projects.md#p51) [P52](agentkernel-v2-projects.md#p52) [P54](agentkernel-v2-projects.md#p54) [P55](agentkernel-v2-projects.md#p55) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P58](agentkernel-v2-projects.md#p58) [P60](agentkernel-v2-projects.md#p60) [P61](agentkernel-v2-projects.md#p61) [P62](agentkernel-v2-projects.md#p62) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M02.1 成员 | 团队、角色、成员、能力、画像、模型偏好、动态加入退出、上下级与任务所有权。 | 审查者换人后旧成员不能代表新成员交付，历史仍能追溯。 |
| M02.2 标识 | 区分任务、计划版本、尝试、执行许可、会话、模型轮次、关联请求和负责人版本。 | 同一会话复用、重试沿用运行号、旧轮迟到三种条件同时出现也不串单。 |
| M02.3 可见性 | 区分可委派成员、平台会话、供应商原生子任务、用户线程及隐藏后台任务。 | 只读子任务可看进度，不能被直接派发、取消或重复计费。 |
| M02.4 所有权 | 支持认领、续租、撤销、接管、交还、负责人变更及转移会话控制。 | 两个接管者并发只有一个获权。跟随角色的问题迁移，具名审批不迁移。显示父项、实际控制者、直接答复权和分组负责人独立核对。 |
| M02.5 身份复用 | 区分外部连接、调用者、授权代次、工作进程实例、逻辑操作与每次发送。 | 旧实例恢复并使用原会话号时，拒绝控制新任务。交接后旧尝试的仍有效报告可送新负责人。 |

<a id="m03"></a>

## M03 任务图与多 Agent 编排

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P06](agentkernel-v2-projects.md#p06) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P13](agentkernel-v2-projects.md#p13) [P14](agentkernel-v2-projects.md#p14) [P23](agentkernel-v2-projects.md#p23) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P28](agentkernel-v2-projects.md#p28) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P47](agentkernel-v2-projects.md#p47) [P52](agentkernel-v2-projects.md#p52) [P53](agentkernel-v2-projects.md#p53) [P54](agentkernel-v2-projects.md#p54) [P55](agentkernel-v2-projects.md#p55) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P58](agentkernel-v2-projects.md#p58) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60) [P61](agentkernel-v2-projects.md#p61) [P62](agentkernel-v2-projects.md#p62) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M03.1 执行图 | 顺序、依赖、并行、动态分裂与汇集，父子和跨任务依赖分开。成功为默认，允许显式等待有效裁决或通过。 | 所有实际依赖环在提交前整体拒绝。有界循环展开为不同步骤实例。必要孙任务未完时祖先不能提前成功。否决仅解锁裁决汇总，技术失败不作否决。 |
| M03.2 汇总 | 全部、任一、指定数量、收集全部错误、失败即止，定义剩余分支继续或取消。 | 三个分支乱序完成，结果按键归位。达到门槛后迟到结果可查且不二次推进。 |
| M03.3 协作模式 | 主管分工、同级互助、独立复核、路由、转交、轮流发言与有上限的讨论或返工。 | 实现者不能自批。复核驳回只重开受影响步骤，达到预算转人工。 |
| M03.4 运行中编辑 | 增删步骤、暂停、恢复、重试单步、动态子图、计划版本并存、循环终止与补偿。 | 修改计划后旧运行可继续。一个分支失败，已确认的其他成果和副作用不重做。 |
| M03.5 可达性 | 动态加边原子查环。汇合按必需输入、剩余可达数量、结果版本和失败策略结算。 | 两个并发改图各自无环，合并有环时拒绝其中一次。三取二已有两败，立即按策略失败或转人工。 |

<a id="m04"></a>

## M04 通信、收件箱与请求

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P13](agentkernel-v2-projects.md#p13) [P15](agentkernel-v2-projects.md#p15) [P17](agentkernel-v2-projects.md#p17) [P19](agentkernel-v2-projects.md#p19) [P20](agentkernel-v2-projects.md#p20) [P21](agentkernel-v2-projects.md#p21) [P22](agentkernel-v2-projects.md#p22) [P23](agentkernel-v2-projects.md#p23) [P26](agentkernel-v2-projects.md#p26) [P27](agentkernel-v2-projects.md#p27) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P35](agentkernel-v2-projects.md#p35) [P36](agentkernel-v2-projects.md#p36) [P37](agentkernel-v2-projects.md#p37) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P45](agentkernel-v2-projects.md#p45) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P49](agentkernel-v2-projects.md#p49) [P51](agentkernel-v2-projects.md#p51) [P53](agentkernel-v2-projects.md#p53) [P54](agentkernel-v2-projects.md#p54) [P58](agentkernel-v2-projects.md#p58) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60) [P62](agentkernel-v2-projects.md#p62) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M04.1 寻址 | 给成员、任务、尝试、角色、主题、项目或组发消息，支持私信、抄送、群发、订阅和优先级。 | 保留首次投递时固定收件人的策略，另支持意图提交时固定。两者都在发送时复查撤权，重试不扩散到新成员。跟随角色的定向问题另按交接规则办理。默认排除发送者和其他团队。 |
| M04.2 交互 | 区分单向通知、请求答复、进度、汇报、升级与转交。支持串联追问、超时、撤回、恢复等待。 | 同文不同 ID 的两个问题倒序回答，分别解除对应等待。进度和聊天不充当答复。 |
| M04.3 收件箱 | 未读、预览、分页、批取、确认、已读、重放、搜索、滞留和异常消息隔离。 | 预览无副作用。重复取件不会重复执行业务，毒消息不阻塞其他收件人。 |
| M04.4 证据 | 分别记录已保存、已排队、已送达、已读、已接单、已有结果和结果已通知。 | 某层无证据就保持未知。传输成功、进程空闲、终端回显都不能生成成果。 |
| M04.5 信件边界 | 区分广播、抄送、具名必答、竞争领取及仅可看不可行动，按收件人保留证据与游标。 | 无收件人可查，迟加入者不补领旧审批。一人确认不能替另一人答复，撤权后禁止补读正文。 |

<a id="m05"></a>

## M05 投递、订阅与唤醒

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P13](agentkernel-v2-projects.md#p13) [P17](agentkernel-v2-projects.md#p17) [P18](agentkernel-v2-projects.md#p18) [P19](agentkernel-v2-projects.md#p19) [P20](agentkernel-v2-projects.md#p20) [P21](agentkernel-v2-projects.md#p21) [P23](agentkernel-v2-projects.md#p23) [P27](agentkernel-v2-projects.md#p27) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P34](agentkernel-v2-projects.md#p34) [P36](agentkernel-v2-projects.md#p36) [P37](agentkernel-v2-projects.md#p37) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P48](agentkernel-v2-projects.md#p48) [P49](agentkernel-v2-projects.md#p49) [P51](agentkernel-v2-projects.md#p51) [P53](agentkernel-v2-projects.md#p53) [P58](agentkernel-v2-projects.md#p58) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60) [P61](agentkernel-v2-projects.md#p61) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M05.1 投递方式 | 按能力选择追加、排队、唤醒、拒绝或经授权中断。支持队列编辑、撤销、立即发与明确的覆盖策略。 | 追加遭拒仍保留旧人工输入。平台未授权时绝不中断，报告实际路线。 |
| M05.2 顺序 | 严格有序通道串行，不同对象并发。约束优先级、批量、背压、超时和离线保留。 | 慢接收者不堵塞其他通道。队列满可见且可恢复，不能静默覆盖。 |
| M05.3 订阅 | 一次性与持续订阅、终态过滤、子树结算、结果合批、提醒合并和防止通知循环。 | 双方互订只收到应有消息。两份结果合并一次唤醒，真实问题不被吞。 |
| M05.4 补送 | 持久意图，核对下游查询及幂等期限，通知失败只补通知。 | 收件后断线不重复执行，键过期仍查不到时显示人工核对入口。 |
| M05.5 顺序与撤销 | 区分严格串行、同边有序与 FIFO 启动后并发完成。合批保存成员清单与代次，发送前复查有效性。 | 批中撤回一项不丢其余，旧批回执不抹去新待办。停止、权限和人类答复另行处理。 |

<a id="m06"></a>

## M06 人工干预、审批与交接

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P13](agentkernel-v2-projects.md#p13) [P15](agentkernel-v2-projects.md#p15) [P16](agentkernel-v2-projects.md#p16) [P17](agentkernel-v2-projects.md#p17) [P19](agentkernel-v2-projects.md#p19) [P21](agentkernel-v2-projects.md#p21) [P23](agentkernel-v2-projects.md#p23) [P24](agentkernel-v2-projects.md#p24) [P26](agentkernel-v2-projects.md#p26) [P27](agentkernel-v2-projects.md#p27) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P35](agentkernel-v2-projects.md#p35) [P37](agentkernel-v2-projects.md#p37) [P38](agentkernel-v2-projects.md#p38) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P48](agentkernel-v2-projects.md#p48) [P50](agentkernel-v2-projects.md#p50) [P51](agentkernel-v2-projects.md#p51) [P53](agentkernel-v2-projects.md#p53) [P55](agentkernel-v2-projects.md#p55) [P56](agentkernel-v2-projects.md#p56) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60) [P62](agentkernel-v2-projects.md#p62)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M06.1 提问 | 可选项、自由回答、原因、链接、期限、提醒、撤销，角色或具名定向。 | 人已回答时撤销排队提醒。重复相同答复幂等，不同答复冲突可见。 |
| M06.2 审批 | 工具权限、决策关卡、独立验收、允许、拒绝、超时和升级。分别保存申请范围、实际生效范围、操作人和依据。 | 授权绑定原调用和尝试，子 Agent 不能代人同意。重启后仍待合法决定。 |
| M06.3 接管 | 暂停自动派发，人工接手、补充指令、移交新负责人或改派，区分工作转交与咨询。 | 在动作认领前后分别交接，已执行动作不会再发，旧控制令牌失效。 |
| M06.4 并发 | 审批仅阻塞相关操作。等待用户时主管仍能响应，按资源实际归还情况继续其他任务。 | 单个成员遇审批，其他成员仍完成。相同成员的有序后续任务不超车。 |
| M06.5 决定范围 | 一次同意绑定主体、调用、参数摘要、版本、资源、允许动作和期限，执行端按当前策略再核验。 | 回复先于等待登记也只消费一次。参数改变、超时、撤权、旧会话均不可复用原批准。 |

<a id="m07"></a>

## M07 持久化与恢复

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P13](agentkernel-v2-projects.md#p13) [P14](agentkernel-v2-projects.md#p14) [P16](agentkernel-v2-projects.md#p16) [P21](agentkernel-v2-projects.md#p21) [P23](agentkernel-v2-projects.md#p23) [P26](agentkernel-v2-projects.md#p26) [P27](agentkernel-v2-projects.md#p27) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P34](agentkernel-v2-projects.md#p34) [P35](agentkernel-v2-projects.md#p35) [P37](agentkernel-v2-projects.md#p37) [P38](agentkernel-v2-projects.md#p38) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P48](agentkernel-v2-projects.md#p48) [P50](agentkernel-v2-projects.md#p50) [P51](agentkernel-v2-projects.md#p51) [P52](agentkernel-v2-projects.md#p52) [P53](agentkernel-v2-projects.md#p53) [P54](agentkernel-v2-projects.md#p54) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P58](agentkernel-v2-projects.md#p58) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M07.1 驱动 | 内存、SQLite、本身已有事务的宿主、PostgreSQL 参考接入。单库内原子提交事件、版本、状态、许可和待执行动作。 | 竞争最后名额时只提交一份。内存模式明确不承诺重启恢复。 |
| M07.2 执行 | 认领、租约、续租、过期核对、退避、重试上限、死信、人工重放，提交后才调用外部。 | 在认领、发送、接收、回执各点退出，恢复能区分没发、已发与无法判断。 |
| M07.3 恢复 | 快照、增量事件、检查点、从游标补读、重启扫描、回放、状态修复与停止屏障。 | 已完成不重跑，已停止不被唤醒，待答复与待通知可恢复。只读回放零外发。 |
| M07.4 运维 | 多进程冲突重读，数据版本迁移、导出导入、备份、回退、保留期、压缩与清理。 | 升级失败可回到先前读写版本，回退窗口内禁止旧版本无法处理的新写入。压缩后保留未结任务、去重窗口、关联和审计。 |
| M07.5 恢复一致性 | 权威快照、按协议验证的交付水位、去重记录与待办共同校验。失去历史时重取投影，备份落后时先冻结写入并对账。 | 已发生外部写入后回滚本地库，旧计时器和旧发送者不得再次生效。缺少权威来源保持可查阻塞。 |

<a id="m08"></a>

## M08 调度、容量与配额

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P13](agentkernel-v2-projects.md#p13) [P19](agentkernel-v2-projects.md#p19) [P23](agentkernel-v2-projects.md#p23) [P25](agentkernel-v2-projects.md#p25) [P28](agentkernel-v2-projects.md#p28) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P34](agentkernel-v2-projects.md#p34) [P35](agentkernel-v2-projects.md#p35) [P36](agentkernel-v2-projects.md#p36) [P38](agentkernel-v2-projects.md#p38) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P48](agentkernel-v2-projects.md#p48) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60) [P62](agentkernel-v2-projects.md#p62)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M08.1 排序 | FIFO、优先级、截止时间、等待加权、按父任务和租户公平轮转、手动插队。 | 两个名额给两组各一份。持续新组不能越过老组，手动工作计入真实容量。 |
| M08.2 约束 | 全局、组织、项目、会话、账号、模型、工作流、步骤池、执行节点和资源标签并发限额取交集。 | 任一维度耗尽即阻塞并展示具体原因，跨进程不能多领最后一位。 |
| M08.3 费用与速率 | 启动速率、请求和 token 预算、成本上限、上下文和轮数限制、限流回退、冷却及预留结算。 | 计费延迟时区分预估和实测，无法估计按明示策略处理。额度耗尽不会静默换账号。分开验证软告警、恢复并发限制、按花费拒绝和包的硬上限。 |
| M08.4 动态调整 | 采集宿主容量、繁忙与压力，支持缩容、恢复、暂停、调度预览、队列上限和超时。 | 容量从 3 降至 1 不误杀既有任务，升回后不漏派。预览与实际选择能逐项解释。 |
| M08.5 跨域许可 | 共享额度归唯一权威。预留、在途、实占、待核对和释放以同一许可去重。调度周期持久记录派发预算和进度。 | 两域争同一账号的最后名额只成功一方，周期中断恢复补齐剩余机会，重放已结束周期不增派。 |

<a id="m09"></a>

## M09 资源和执行生命周期

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P12](agentkernel-v2-projects.md#p12) [P13](agentkernel-v2-projects.md#p13) [P14](agentkernel-v2-projects.md#p14) [P15](agentkernel-v2-projects.md#p15) [P16](agentkernel-v2-projects.md#p16) [P19](agentkernel-v2-projects.md#p19) [P20](agentkernel-v2-projects.md#p20) [P21](agentkernel-v2-projects.md#p21) [P22](agentkernel-v2-projects.md#p22) [P23](agentkernel-v2-projects.md#p23) [P24](agentkernel-v2-projects.md#p24) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P27](agentkernel-v2-projects.md#p27) [P28](agentkernel-v2-projects.md#p28) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P33](agentkernel-v2-projects.md#p33) [P34](agentkernel-v2-projects.md#p34) [P35](agentkernel-v2-projects.md#p35) [P37](agentkernel-v2-projects.md#p37) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P48](agentkernel-v2-projects.md#p48) [P49](agentkernel-v2-projects.md#p49) [P50](agentkernel-v2-projects.md#p50) [P53](agentkernel-v2-projects.md#p53) [P55](agentkernel-v2-projects.md#p55) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P58](agentkernel-v2-projects.md#p58) [P60](agentkernel-v2-projects.md#p60) [P61](agentkernel-v2-projects.md#p61) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M09.1 分开记账 | 分别跟踪活跃轮次、驻留进程、文件占用、工作区、构建资源和远端执行权。 | 单槽父任务交还轮次后子任务可运行。驻留进程仍占其真实资源。 |
| M09.2 进程 | 启动预留、连接、复用、探活、挂起、重新附着、休眠、保留、释放、归档与销毁。 | 结算、会话休眠、进程已死可独立查询。断线或 PID 复用不能错误释放。 |
| M09.3 争用 | 独占与共享锁、原子多资源获取、租约和冲突提示，识别递归抢锁和循环等待。 | 两个任务反向申请资源不会各占一半永久等待。软预约不能冒充强制隔离。 |
| M09.4 中断 | 区分立即停止、获权轮末排空、超时升级、当前轮、单运行、指定执行树和后台工作。按范围确认并保留输出。 | 旧释放不扣新许可。停止未确认时不启动替代写入者，晚到结果留痕。即便父项终态仍处理已提交的停止义务，不能误停独立标签。轮末排空仍可能调用工具，不可用于强制停止或撤权。 |
| M09.5 资源归属 | 区分借用、任务临时、共享和明确保留。就绪探测须指向本次实例，保留要有接收者。分别报告业务、清理和残余风险。 | 取消 A 后只清理 A 的服务与浏览器，B 和原服务仍工作。端口被占、脱离进程组或失联不得报已清理。 |

<a id="m10"></a>

## M10 运行时适配与执行协议

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P12](agentkernel-v2-projects.md#p12) [P13](agentkernel-v2-projects.md#p13) [P15](agentkernel-v2-projects.md#p15) [P16](agentkernel-v2-projects.md#p16) [P17](agentkernel-v2-projects.md#p17) [P18](agentkernel-v2-projects.md#p18) [P19](agentkernel-v2-projects.md#p19) [P20](agentkernel-v2-projects.md#p20) [P22](agentkernel-v2-projects.md#p22) [P23](agentkernel-v2-projects.md#p23) [P24](agentkernel-v2-projects.md#p24) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P28](agentkernel-v2-projects.md#p28) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P33](agentkernel-v2-projects.md#p33) [P34](agentkernel-v2-projects.md#p34) [P36](agentkernel-v2-projects.md#p36) [P37](agentkernel-v2-projects.md#p37) [P38](agentkernel-v2-projects.md#p38) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P48](agentkernel-v2-projects.md#p48) [P50](agentkernel-v2-projects.md#p50) [P53](agentkernel-v2-projects.md#p53) [P55](agentkernel-v2-projects.md#p55) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P58](agentkernel-v2-projects.md#p58) [P60](agentkernel-v2-projects.md#p60) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M10.1 能力协商 | 注册与发现、版本、可用模型、工具、会话范围、输入方式、回执强度、恢复与取消能力。 | 对未支持能力明确拒绝或按允许策略降级，禁止猜测成功。旧客户端也能陈述限制。 |
| M10.2 执行 | 统一启动、续办、流事件、工具、用量、审批、显式结果、取消、状态查证和关闭。 | 断流重连不重复工具调用。切模型前遇未决权限要拒绝或显式解除。 |
| M10.3 适配器 | 函数、已有会话、Codex、Claude Code、OpenCode、Gemini CLI、Pi、通用进程和终端，每种有独立能力表。 | 每个适配器均以真实入口运行适用契约，弱通道缺少结果时只能报未知。只查版本不合格。 |
| M10.4 开放协议 | MCP 工具与资源、ACP 会话、A2A 远端任务、CLI/JSON 和回调接入。 | 请求、上下文、执行和消息编号往返可追溯。协议断开后不从头再跑。 |
| M10.5 协议差异 | 按下表固定协议版本、协商结果和失效行为，区分立即答复、长期任务、只读观察和控制。 | 能力撤销后缓存失效，重连用原标识查证，未知扩展不被解释为成功。 |

### 协议对照

以下是 M10.4、M10.5 和 M16.5 的约束。官方页面查阅于 2026-12-30。G0 锁定静态文义与文档声明的能力。G5 记录客户端和服务器协商后的版本交集，保留不同版本的真实交互样本。

| 协议 | 映射和验证 |
|---|---|
| [ACP 子会话](https://agentclientprotocol.com/protocol/v1/subagents) | 观察与取消能力分开。能力对象整体替换，清空后不能再取消。不能凭子会话号自行 prompt、load 或 resume。父停止后逐个核对非等待后代 |
| [A2A 生命周期](https://a2a-protocol.org/latest/topics/life-of-a-task/) | 即时 Message 和持久 Task 分流，同 context 可以有多个任务。终态返工新建任务并引用原产物。缺授权与缺输入独立处理 |
| [MCP Tasks 扩展](https://modelcontextprotocol.io/extensions/tasks/overview) | 协商扩展后仍分直接返回和任务句柄。测查询、input_required、逐请求答复、终态取回、过期和不支持扩展。禁止从断流推断取消 |
| [AG-UI 事件](https://docs.ag-ui.com/concepts/events) | 参考界面验证快照与增量重建，客户端事件不得替代业务回执。缺失序号时由宿主提供水位或重新取快照 |

恢复测试还要覆盖 [LangGraph 部分写入](https://docs.langchain.com/oss/python/langgraph/checkpointers)、[Microsoft 工作流入口检查点](https://learn.microsoft.com/en-us/agent-framework/workflows/checkpoints)、[Mastra 路径与 foreach 索引](https://mastra.ai/docs/workflows/suspend-and-resume)及 [Deep Agents 实验性分叉](https://docs.langchain.com/oss/python/deepagents/async-subagents)。分别验证成功分支不重做、收到答复即崩溃、同名步骤只恢复一项、分叉后后续消息隔离。

<a id="m11"></a>

## M11 工作区、文件与交付物

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P12](agentkernel-v2-projects.md#p12) [P13](agentkernel-v2-projects.md#p13) [P16](agentkernel-v2-projects.md#p16) [P17](agentkernel-v2-projects.md#p17) [P18](agentkernel-v2-projects.md#p18) [P19](agentkernel-v2-projects.md#p19) [P20](agentkernel-v2-projects.md#p20) [P21](agentkernel-v2-projects.md#p21) [P23](agentkernel-v2-projects.md#p23) [P25](agentkernel-v2-projects.md#p25) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P33](agentkernel-v2-projects.md#p33) [P34](agentkernel-v2-projects.md#p34) [P35](agentkernel-v2-projects.md#p35) [P37](agentkernel-v2-projects.md#p37) [P39](agentkernel-v2-projects.md#p39) [P40](agentkernel-v2-projects.md#p40) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P48](agentkernel-v2-projects.md#p48) [P49](agentkernel-v2-projects.md#p49) [P50](agentkernel-v2-projects.md#p50) [P51](agentkernel-v2-projects.md#p51) [P57](agentkernel-v2-projects.md#p57) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M11.1 隔离 | 共享目录、Git 分支和 worktree、克隆、沙箱、初始化与清理钩子、工作区谱系与归档恢复。 | 创建中途失败可安全重试。同路径重建后旧任务不会删除新目录，未保存改动默认保留。 |
| M11.2 冲突 | 文件预约、路径范围、读写冲突、过期续订、显式覆盖、并行版本比较。 | 两名作者改同路径可预警、串行或隔离，不能无声覆盖。记录实际采用的策略。 |
| M11.3 产物 | 提交、差异、测试结果、日志、附件、引用权限、版本、有效期和来源链。 | 审查意见绑定具体版本。补丁改变后旧批准不能批准新补丁，过期引用可诊断。 |
| M11.4 集成 | 准备、评审、返工、选择候选、应用、冲突解决、合并预览、回滚与工作区回收。 | 两个候选只纳入选中版本。冲突保留工作区及证据。外部写入需要独立显式授权。 |
| M11.5 跨工具附件 | 通过授权引用传递版本化原件，按目标能力提供字节、临时文件或上传句柄。限类型、大小、目的地、有效期。 | 同路径不同文件系统、上传成功但响应丢失、过期和部分写入分测。核验内容和接收回执，原件不进普通日志。 |

<a id="m12"></a>

## M12 跨主机、分布式与沙箱

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P13](agentkernel-v2-projects.md#p13) [P14](agentkernel-v2-projects.md#p14) [P19](agentkernel-v2-projects.md#p19) [P21](agentkernel-v2-projects.md#p21) [P23](agentkernel-v2-projects.md#p23) [P26](agentkernel-v2-projects.md#p26) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P34](agentkernel-v2-projects.md#p34) [P37](agentkernel-v2-projects.md#p37) [P38](agentkernel-v2-projects.md#p38) [P40](agentkernel-v2-projects.md#p40) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P46](agentkernel-v2-projects.md#p46) [P48](agentkernel-v2-projects.md#p48) [P50](agentkernel-v2-projects.md#p50) [P52](agentkernel-v2-projects.md#p52) [P53](agentkernel-v2-projects.md#p53) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P60](agentkernel-v2-projects.md#p60)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M12.1 节点 | 注册、可信配对、能力发现、心跳、在线范围、标签、亲和性及显式指定机器或环境。 | 目标离线返回等待或失败，不改派未授权主机。重装同名主机不能继承旧权。 |
| M12.2 派发 | 本地、SSH、已配对主机、容器或沙箱后端，映射远端项目、会话和任务，支持反向消息。 | 跨机启动成功后本地断线，按原键找回任务。远端列表不完整不能推断进程已死。 |
| M12.3 接管 | 跨机交接、导出导入、恢复会话、切换执行后端、分区后的对账与重新附着。 | 导入确认丢失，两端同时恢复也只有一个写入者。无法证明时冻结写入。 |
| M12.4 约束 | 工具、目录、网络、凭据和资源限制取应用与执行环境的交集，资源按尝试清理。 | 禁用命令或无能力强制隔离时安全失败。测试不向远端传完整宿主环境或私密正文。 |
| M12.5 链路重建 | 配对代次、主机实例、导入游标、原操作键与远端任务绑定。无共同权威时禁止双端新写。 | 重配后旧消息不进入新工作域。坏项不可假确认，修复后按原游标继续，重复导入无二次效果。 |

<a id="m13"></a>

## M13 持久工作流与自动化

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P13](agentkernel-v2-projects.md#p13) [P14](agentkernel-v2-projects.md#p14) [P19](agentkernel-v2-projects.md#p19) [P21](agentkernel-v2-projects.md#p21) [P23](agentkernel-v2-projects.md#p23) [P26](agentkernel-v2-projects.md#p26) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P37](agentkernel-v2-projects.md#p37) [P38](agentkernel-v2-projects.md#p38) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P48](agentkernel-v2-projects.md#p48) [P52](agentkernel-v2-projects.md#p52) [P53](agentkernel-v2-projects.md#p53) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P58](agentkernel-v2-projects.md#p58) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M13.1 定义 | 具名步骤、类型输入输出、代码与 Agent 混排、分支、子流程、版本、共享状态、每轮屏障和恢复令牌。 | 同轮写入可配置在下一轮可见。旧定义仍可恢复，输入错误在外部动作前失败。 |
| M13.2 等待 | 信号、定时器、人工决定、外部条件、结果 schema、安静期、步骤超时及暂停续办。 | 信号先到也可消费一次。轮次结束但缺结构化结果时不能提前通过。 |
| M13.3 触发 | 手动、间隔、时区日程、心跳、Webhook、工单、PR、评论、聊天事件，支持错过策略与去重。 | 同一投递重试只触发一次。心跳续原会话，独立计划开新会话，离线补跑策略可核对。 |
| M13.4 管理 | 启停、预检、试运行、热更新、批量导入、标签、查询、历史和失败补偿。 | 预检命令失败标跳过，预检器外层超时按宿主失败语义记录，均不消耗模型重试。更新定义不会让同一键开启第二份工作。 |
| M13.5 精确续办 | 按定义版本、步骤完整路径、循环轮次、集合元素和待答号寻址。区分暂存输出、已提交检查点和分叉执行。 | 同名内层步骤仅恢复指定项。失败或撤销不发布暂存值，成功分支已持久的结果可复用。定时回拨不重触发。 |

<a id="m14"></a>

## M14 项目、看板与开发流程

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P08](agentkernel-v2-projects.md#p08) [P10](agentkernel-v2-projects.md#p10) [P13](agentkernel-v2-projects.md#p13) [P15](agentkernel-v2-projects.md#p15) [P19](agentkernel-v2-projects.md#p19) [P20](agentkernel-v2-projects.md#p20) [P21](agentkernel-v2-projects.md#p21) [P23](agentkernel-v2-projects.md#p23) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P37](agentkernel-v2-projects.md#p37) [P40](agentkernel-v2-projects.md#p40) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P46](agentkernel-v2-projects.md#p46) [P50](agentkernel-v2-projects.md#p50) [P51](agentkernel-v2-projects.md#p51) [P53](agentkernel-v2-projects.md#p53) [P57](agentkernel-v2-projects.md#p57) [P60](agentkernel-v2-projects.md#p60)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M14.1 任务管理 | 项目、目标、任务板、列、依赖、负责人、优先级、团队、批次、标签、评论、里程碑和阻塞原因。 | 移动卡片同步状态，不能跳过依赖或审批。多人同时领取只生成一次派工。 |
| M14.2 工单 | 接收分派、按工单接续会话、评论增量、状态回写、撤单与恢复，同步外部身份。 | 执行时新增评论不会被旧结果吞掉。外部关闭后停止继续派发。 |
| M14.3 研发流程 | 需求分解、并行开发、自动检查、独立评审、返工和 PR 监听。 | 新提交到达后旧检查通过不得触发合并。评审退回不重做已确认的无关分支。 |
| M14.4 外部集成 | GitHub 及通用工单接口、聊天线程、通知与双向回调，读取和写入不同权限。 | 同一消息多入口到达按来源去重。失败可补送，写入不反向触发无限循环。 |
| M14.5 输入水位 | 每次执行记录所含评论、工单版本、目标提交和已处理触发集合。外部回写按来源和版本判定。主动阻塞独立于依赖解除。 | 关闭与新评论并发时不吞事件也不自动重开，延迟回调不覆盖更新版本或重复发布。 |

<a id="m15"></a>

## M15 上下文、共享状态与记忆

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P13](agentkernel-v2-projects.md#p13) [P14](agentkernel-v2-projects.md#p14) [P17](agentkernel-v2-projects.md#p17) [P19](agentkernel-v2-projects.md#p19) [P20](agentkernel-v2-projects.md#p20) [P21](agentkernel-v2-projects.md#p21) [P23](agentkernel-v2-projects.md#p23) [P24](agentkernel-v2-projects.md#p24) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P28](agentkernel-v2-projects.md#p28) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P37](agentkernel-v2-projects.md#p37) [P40](agentkernel-v2-projects.md#p40) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P52](agentkernel-v2-projects.md#p52) [P53](agentkernel-v2-projects.md#p53) [P54](agentkernel-v2-projects.md#p54) [P55](agentkernel-v2-projects.md#p55) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60) [P61](agentkernel-v2-projects.md#p61) [P62](agentkernel-v2-projects.md#p62) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M15.1 输入 | 任务说明、角色、约束、选定前置输出、共享文件和独立上下文，支持继续或开新会话。 | 给独立审查者只传指定版本、需求和测试，隐藏其他任务和私信。 |
| M15.2 历史 | 结构化交接、上下文预算、截断、压缩、检查点、会话分叉、历史回退与来源引用。 | 压缩或回退后仍可核对未答问题和待发消息。旧历史不再作为当前结果。 |
| M15.3 共享 | 按用户、团队、项目及运行隔离键值状态、工件引用、记忆读写、检索接口与并发合并规则。 | 并发写同键按版本冲突或预设合并，未授权跨项目读取失败且可审计。 |
| M15.4 成果归集 | 流式增量、状态摘要、部分交付、结构化输出验证、退回补正和跨分支汇总。 | 乱序与重复增量不会覆盖已验收版本。单个结果格式错误仅要求对应分支补交。 |
| M15.5 分叉范围 | 明示复制的可见历史、记忆、文件引用和待办，历史分叉另给身份与写权限。 | 压缩后只传获准快照，后续私信不回流。脱敏摘要不得代替具名审批和工具结果。 |

<a id="m16"></a>

## M16 终端、编辑器、桌面与多端界面

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P04](agentkernel-v2-projects.md#p04) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P08](agentkernel-v2-projects.md#p08) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P12](agentkernel-v2-projects.md#p12) [P13](agentkernel-v2-projects.md#p13) [P15](agentkernel-v2-projects.md#p15) [P16](agentkernel-v2-projects.md#p16) [P17](agentkernel-v2-projects.md#p17) [P18](agentkernel-v2-projects.md#p18) [P19](agentkernel-v2-projects.md#p19) [P20](agentkernel-v2-projects.md#p20) [P21](agentkernel-v2-projects.md#p21) [P22](agentkernel-v2-projects.md#p22) [P23](agentkernel-v2-projects.md#p23) [P24](agentkernel-v2-projects.md#p24) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P27](agentkernel-v2-projects.md#p27) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P33](agentkernel-v2-projects.md#p33) [P34](agentkernel-v2-projects.md#p34) [P35](agentkernel-v2-projects.md#p35) [P37](agentkernel-v2-projects.md#p37) [P40](agentkernel-v2-projects.md#p40) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P47](agentkernel-v2-projects.md#p47) [P49](agentkernel-v2-projects.md#p49) [P50](agentkernel-v2-projects.md#p50) [P51](agentkernel-v2-projects.md#p51) [P57](agentkernel-v2-projects.md#p57) [P60](agentkernel-v2-projects.md#p60)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M16.1 工作台 | 可嵌入任务树、看板、线程、队列、分屏、进度、依赖、结果差异与工作区切换，附可操作参考界面。 | 用户在参考界面完成派发、查看阻塞、审批、取消、重试、查看差异和交接。仅有事件字段不通过。 |
| M16.2 终端 | CLI、结构化输出、tmux 或 PTY 窗格、输入、附着、保持或释放、历史与定位。 | 窗格重建后先核实身份，输入回显不能充当结果，释放后仍可读已归档记录。 |
| M16.3 多端 | 桌面或编辑器面板、移动端响应式视图、跨设备接续、断线补读、后台可见性和已读同步。 | 两个客户端同时操作同一审批只有一份有效结果。历史截断后重建视图，不复活旧任务。 |
| M16.4 提醒 | 跨端提醒、未读、静音、优先级、限流、深链、批次和操作回执。 | 被静音的提醒不丢任务，重开页面可定位到正确工作区与尝试，链接不能扩大权限。 |
| M16.5 视图重建 | 客户端按快照版本和增量序列合并，区分历史、离线和当前状态，操作需提交时再校验。 | 增量跳号转补读，过期快照不回滚新决定，旧界面重连不补发已完成操作。 |

<a id="m17"></a>

## M17 权限、策略与扩展

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P12](agentkernel-v2-projects.md#p12) [P13](agentkernel-v2-projects.md#p13) [P15](agentkernel-v2-projects.md#p15) [P17](agentkernel-v2-projects.md#p17) [P18](agentkernel-v2-projects.md#p18) [P19](agentkernel-v2-projects.md#p19) [P20](agentkernel-v2-projects.md#p20) [P21](agentkernel-v2-projects.md#p21) [P23](agentkernel-v2-projects.md#p23) [P24](agentkernel-v2-projects.md#p24) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P28](agentkernel-v2-projects.md#p28) [P29](agentkernel-v2-projects.md#p29) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P36](agentkernel-v2-projects.md#p36) [P37](agentkernel-v2-projects.md#p37) [P38](agentkernel-v2-projects.md#p38) [P40](agentkernel-v2-projects.md#p40) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P48](agentkernel-v2-projects.md#p48) [P49](agentkernel-v2-projects.md#p49) [P50](agentkernel-v2-projects.md#p50) [P53](agentkernel-v2-projects.md#p53) [P54](agentkernel-v2-projects.md#p54) [P55](agentkernel-v2-projects.md#p55) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P58](agentkernel-v2-projects.md#p58) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60) [P61](agentkernel-v2-projects.md#p61) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M17.1 隔离 | 绑定租户、项目、团队、成员与经过验证的调用方，限定主体能看、能发、能改、能审批的对象。 | 伪造正文、跨域标识和越权旧持有者全部被拒，查询或日志不能侧漏私有对象。 |
| M17.2 权限 | 委派权限只收窄，按工具、路径和操作检查，支持只读、人工确认、策略钩子和动态撤权。 | 排队后撤权，在外部调用前再次校验。插件停用后旧令牌不能再产生动作。 |
| M17.3 扩展 | 插件注册、工具分组、模板、技能、生命周期钩子、版本协商、执行前阻止和事后观察。 | 前置策略拒绝不自动重试。事后观察器出错不撤销已提交结果，重复注册无重复工具。 |
| M17.4 隐私 | 正文与元数据分离、引用取用、凭据留在原环境、审计、清理和导出。 | 使用假敏感值扫描日志及证据包，越权读取与未脱敏命中为零，过期对象无法再取回。 |
| M17.5 实际强制 | 区分插件服务账号和最终用户，声明哪些调用绕过钩子。模型文本、工作树、附件和工具输出均为非可信输入。 | 工具预批或钩子超时不能绕过必需授权。无强制点时拒绝接管，后台作业不得借管理员身份补发。 |

<a id="m18"></a>

## M18 观测、诊断、运维与成本

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P05](agentkernel-v2-projects.md#p05) [P06](agentkernel-v2-projects.md#p06) [P07](agentkernel-v2-projects.md#p07) [P08](agentkernel-v2-projects.md#p08) [P09](agentkernel-v2-projects.md#p09) [P10](agentkernel-v2-projects.md#p10) [P11](agentkernel-v2-projects.md#p11) [P13](agentkernel-v2-projects.md#p13) [P19](agentkernel-v2-projects.md#p19) [P20](agentkernel-v2-projects.md#p20) [P21](agentkernel-v2-projects.md#p21) [P22](agentkernel-v2-projects.md#p22) [P23](agentkernel-v2-projects.md#p23) [P25](agentkernel-v2-projects.md#p25) [P26](agentkernel-v2-projects.md#p26) [P27](agentkernel-v2-projects.md#p27) [P30](agentkernel-v2-projects.md#p30) [P31](agentkernel-v2-projects.md#p31) [P32](agentkernel-v2-projects.md#p32) [P37](agentkernel-v2-projects.md#p37) [P40](agentkernel-v2-projects.md#p40) [P41](agentkernel-v2-projects.md#p41) [P42](agentkernel-v2-projects.md#p42) [P43](agentkernel-v2-projects.md#p43) [P44](agentkernel-v2-projects.md#p44) [P45](agentkernel-v2-projects.md#p45) [P46](agentkernel-v2-projects.md#p46) [P47](agentkernel-v2-projects.md#p47) [P48](agentkernel-v2-projects.md#p48) [P49](agentkernel-v2-projects.md#p49) [P50](agentkernel-v2-projects.md#p50) [P54](agentkernel-v2-projects.md#p54) [P56](agentkernel-v2-projects.md#p56) [P57](agentkernel-v2-projects.md#p57) [P59](agentkernel-v2-projects.md#p59) [P60](agentkernel-v2-projects.md#p60)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M18.1 解释 | 查询状态、决策原因、被跳过候选、等待链、容量来源、下次重试与可执行的恢复建议。 | 同一阻塞在界面、CLI、SDK 解释一致。只读诊断不消费邮件、改变已读状态、推进游标或自动刷新插件。 |
| M18.2 追踪 | 事件时间线、关联 ID、跨组件追踪、指标、订阅、结构化日志、离线回放和失败导出。 | 用脱敏记录恢复一次决策，输出相同动作和原因，实际调用执行器次数为零。 |
| M18.3 用量 | 排队与运行延迟、成功、取消、未知、重派、模型用量、额度及费用台账。 | 状态分母可核对，缓存命中、估算、缺失值分列。重复回执不重复记账。 |
| M18.4 运维 | 健康、滞留告警、队列检查、暂停排空、人工复核、受控重放、版本与兼容性诊断。 | 停机时不接新活，重启后可定位所有未决动作。操作员可查清卡住原因并安全续办。 |
| M18.5 人工核对 | 暴露未知原因、最近证据、冻结范围、核对期限和受权处置。保留更正与处置人的审计记录。 | 已证实、证实未发生、仍未知走不同分支。人工接受风险不能伪造下游回执或释放无证据的占用。 |

<a id="m19"></a>

## M19 平台嵌入与兼容适配

对照 [P01](agentkernel-v2-projects.md#p01) [P02](agentkernel-v2-projects.md#p02) [P03](agentkernel-v2-projects.md#p03) [P06](agentkernel-v2-projects.md#p06) [P13](agentkernel-v2-projects.md#p13) [P26](agentkernel-v2-projects.md#p26) [P31](agentkernel-v2-projects.md#p31) [P42](agentkernel-v2-projects.md#p42) [P61](agentkernel-v2-projects.md#p61) [P63](agentkernel-v2-projects.md#p63)

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M19.1 Paseo | 发布候选插件接真实 daemon、会话、工具注册、工作流、事件和回执。 | 实现、复核、返工、停止与重启通过，复用平台身份和存储能力，能关闭插件退回原路径。 |
| M19.2 T3 Code | 在事件投影、委派调度和完成投递处提供最小集成补丁，复用 Effect、事务和执行器。 | 只读比较无外发，再分别切换一个决策，执行者始终唯一，停用后存量任务可结算。 |
| M19.3 Orca | 接 Run、Task、Dispatch、信箱、问题、原生聊天、终端与远端 worker，保持原指令兼容。 | 派单、回答、重试和释放均走真实宿主路径，旧派发不能覆盖新派发。 |
| M19.4 迁移 | 按能力启用，历史导入、只读比较、差异解释、按工作域切换、排空回退与升级说明。 | 三个宿主各演练一次混合版本和失败回滚，既有工作不丢失，业务专用判断不进入核心。 |
| M19.5 局部接入 | 按职责在决策前限制可写状态和动作。影子模式不分配宿主标识、不消费、不改变游标。 | 同一事实同时启用派发和投递，只接管其一时另一项权威状态与原生基线一致。旧代次不能再认领。 |

<a id="takeover"></a>

### 完整调度接管的八项责任

K01 至 K08 是 M19 的强制跨模块验收。原有 100 个 M 子项及每条平台用例继续生效。Orca、Paseo、T3 Code 各自必须实现八项。同一个测试可以同时举证多个编号，但不能只测一条路径关闭整类责任。首验阶段表示共享部分的最早检查点，G6c 各家执行真实替换，G6 汇合，G8 同一候选复测。三种模式的适用边界见[主案](prd-agentkernel-v2.md#modes)。

| 必须由 L2 内核作出的决定 | 从宿主取得什么，原实现要退出哪部分 | 宿主必须保留什么 | 反例与首验 |
|---|---|---|---|
| K01 委派与准入 · M02.2、M17.2 | 输入请求、显式选择、能力、权限和实例。决定受理、复用或新建，绑定执行目标与尝试。所有来源走同一命令去重 | 主体验证、可用账号与执行端、工作区隔离和真实创建 | 旧许可、同键异载荷、禁用后重名工具不得启动，合法指定目标不被重选。G1、G2a |
| K02 依赖与工作流 · M03.1、M03.5、M13.1 | 从步骤、等待边、审核裁决和版本决定可达性、就绪、分支、汇合、返工和下一步。包括动态委派及有界循环 | 原生定义的读取和校验、可信产物引用、审批记录与步骤执行 | 并发反向加边不成环，回答仅解除相应阻塞。业务否决可汇总但不放行。G3、G5 |
| K03 排队与选择 · M08.1、M08.4 | 决定排队、优先级、目标选择、公平轮转、老化、截止及队列顺序。必须看得到被旧过滤器排除的候选及理由 | 合法目标范围、稳定序号、查询索引、忙碌与限流事实 | 按 C06 固定候选，仅切换包内 FIFO 与全池严格优先级，实际首发者必须反转。公平轮转按 C03 另验。旧 SQL 的排序、截断不能预先决定结果。G4 |
| K04 资源与派发 · M08.2、M08.5、M09.1 | 根据本地与远端占用决定整组预留、让位、启动、恢复和许可消耗。对同一共享池统一选择 | 实例和进程证据、物理上限、互斥、条件扣减、凭据与执行。终检失败退回重算 | 双进程争一位只允许一个真实启动。回调结束或进程失联不能自动释放资源。G1R、G4 |
| K05 通信与唤醒 · M04.2、M05.1、M05.5 | 决定消息归属、投递顺序、追加或排队、合批、答复匹配、通知抑制及谁可以被唤醒 | 用户原文、原生信箱、协议编解码、具名审批、最终工具授权与消息实际发送 | 迟答、跨域、纯通知循环、人工插话不串单。静音时仍可查结果。G2a、G3 |
| K06 结果与推进 · M02.5、M04.4、M06.5 | 判定有效尝试、产物版本、重复或冲突、可更正范围、哪些下游应继续。有效结果与审查裁决独立 | 可信报告来源、产物读取、真人决定、原生状态与审计提交 | 两任务同会话乱序各结一次，交换两组有效编号仍拒绝。迟报不覆盖后继。G2a、G3 |
| K07 时钟与恢复 · M05.4、M07.3、M13.3 | 决定何时触发、漏跑处置、退避、补发、改派、重试次数及是否重建尝试。恢复扫描提交候选，不准自行开工 | 时钟与唤醒装置、历史与检查点、实际接收查询、受限传输重连 | 定时、重启恢复、手动重试并发时同一效果至多一次。无证据须可核对，不得盲发。G1R、G3、G5 |
| K08 停止与交还 · M06.3、M09.4、M19.4 | 决定受控范围、停止屏障、维护中的排空、移交、重建、何时归还占用。区分暂停与销毁 | 立即撤权和紧急制动、真实终止、保留人工终端、进程退出与工作区释放证据 | 旧进程恢复、配对变更、交还失败时禁止双写或误杀。仍能查询和紧急停止。G1R、G4、G5 |

**范围如何封口。** 三家各按固定主版清点全部能改变上述决定的生产入口，含默认与非默认 UI、CLI、SDK、工具、后台作业、历史兼容、断线重连及跨机路径。从最终启动、外发、释放等写入点反向追到每个调用者。不得只把插件创建的、带新标签的或单机任务定义为受管。普通聊天、人工操作、外部工作流一旦能改变协作状态、唤醒任务或竞争资源，其相关分支同样要登记。授权范围之外的提供方内部子任务保留原有可见性和控制限制，记录其真实占用，不能假造可控身份。实际可控但无法挂接的入口一律标受阻。

**逐处作决定。** 已经分离的纯判断在原调用点替换。与数据库、定时器、会话和网络调用混在一起的判断先抽出事实与条件写入。缺失的行为标新增，不能算旧代码删除。保留硬约束须列输入、拒绝条件和失败结果。能在两个同样合法的候选间决定先后、用新键重新尝试或独立唤醒任务的逻辑，一律归调度决策。调用真实进程和检查硬限不构成第二个调度器。

| 固定主版 | 能先替换的函数级判断 | 需要拆开的路径 | 不能移走的证据与强制点 |
|---|---|---|---|
| [Orca 逐处表](../architecture/coordination/coverage/orca.md#replacement) | [workerReportRefusal](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/workers/reports/worker-report-admission.ts#L34-L53) 根据停止和当前进程事实判定报告能否接收。只替换判定，保留错误格式 | 建单与关卡解锁、本地和远端认领、直接派发、报告纠正、邮箱触发与恢复 | 进程的实际所有者、明确的 worker 指令、终端和聊天语义、事务、远端预留与撤权 |
| [Paseo 逐处表](../architecture/coordination/coverage/paseo.md#replacement) | [computeBackoffMs、trailingStepFailures](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/workflows/src/internal/step-retry.ts#L124-L160) 按同一循环轮次计算失败次数和退避 | [handleStepFailure](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/workflows/src/internal/engine.ts#L546-L595) 混有释放、唤醒和重试。daemon 另有队列、订阅、计划、Hub 与自动续办 | 会话、逐条可信来源、队列写入和授权。只加插件无法证明替换了守护进程的决定 |
| [T3 Code 逐处表](../architecture/coordination/coverage/t3code.md#replacement) | [nextJob](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/DelegateLaunches.ts#L328-L349) 根据待处理项、资源冲突和轮转顺序选候选 | SQL 预筛、委派池、工作流池、父批次投递、定时及重启唤醒、远端接替 | 账号可用事实、原生事务与投影、实际名额核销、提供方启动和 Effect 执行 |

这里的“先替换”指调用点能接收等价领域数据。源码能否直接调用、保留函数体、需要拆开或须自行补齐，分别见 [Orca](../architecture/coordination/coverage/orca.md#reuse-code)、[Paseo](../architecture/coordination/coverage/paseo.md#reuse-code)、[T3 Code](../architecture/coordination/coverage/t3code.md#reuse-code)。尚未证明接口可以原样替换、无需改宿主或节省代码。以[真实模块替换实验](test-spec-agentkernel-v2.md#replacement)裁决。

<a id="m20"></a>

## M20 跨语言与发行

对照 [P02](agentkernel-v2-projects.md#p02) [P07](agentkernel-v2-projects.md#p07) [P10](agentkernel-v2-projects.md#p10) [P30](agentkernel-v2-projects.md#p30) [P35](agentkernel-v2-projects.md#p35) [P42](agentkernel-v2-projects.md#p42) [P57](agentkernel-v2-projects.md#p57) [P58](agentkernel-v2-projects.md#p58) [P60](agentkernel-v2-projects.md#p60)

来自直接安装、多语言接入与现有包兼容的产品目标。其他语言必须声明支持范围。

| 编号 | 交付要求 | 最低验收示例 |
|---|---|---|
| M20.1 分发 | npm 包及可选入口，最小示例、类型、版本兼容表、迁移指南、变更记录和可重复安装。 | 在仓库外安装打包文件，核对公开导出、依赖与许可。公开安装要有真实发布记录。 |
| M20.2 Python | 原生 Python 协作入口复用既有调度器，可安装 wheel，异步取消、恢复与事件和 JS 对齐。 | 纯 Python 项目无需安装 Node，跨语言回放共享用例逐项比较状态和外部动作。 |
| M20.3 其他宿主 | 语言无关的版本化事件协议、Go 与 Rust 嵌入示例、Swift 客户端示例和一致性用例。 | 每种示例从独立消费项目发起工作、处理问题和取得结果，标明本地绑定或客户端的实际依赖。 |
| M20.4 采用 | 中英文快速开始、真实迁移补丁、故障手册、集成成本清单、兼容窗口和弃用政策。 | 新项目与三个成熟项目均能复现对照。上游合并、实际安装、二次使用分别记录。 |
| M20.5 线协议兼容 | 固定必填字段、时钟单位、整数范围、空值、未知标签、规范化载荷和版本协商。运行时与持久格式独立版本化。 | 多语言回放大整数 ID、Unicode、缺字段和未知动作。不支持的写入先拒绝，升级失败后保留可读未决记录。 |

<a id="hosts"></a>

## 三家平台专项用例

[原版调查与目录边界](../architecture/coordination/coverage/inspection.md)记录真实观测和静态推导。未明确授予的动作禁止从工具可见性推断。

每家 01 至 12 的原链接保留作历史或兼容样本，13 至 17 依据 2026-12-30 抽查追加。下表固定 A/B 主提交。G0b 已按所选版本重定位旧用例。逐行证据和强制增补见 [T3 Code](../architecture/coordination/coverage/t3code.md)、[Orca](../architecture/coordination/coverage/orca.md)、[Paseo](../architecture/coordination/coverage/paseo.md)。不能跨提交拼一次通过。替换主版本须登记差异并重做两组，不能以旧版缺能力免验。

| 平台与冻结主 SHA | G6b 的 L1 接入点 | L1 仍由宿主负责 | 不可行时 |
|---|---|---|---|
| [T3 Code d162d2b4](https://github.com/pingdotgg/t3code/tree/d162d2b47b5fcc405cb5aea78ade8af5dca27faf) | 在完成投递处捕获一次不可变输入，比较合批、推迟、抑制的决定。再以固定补丁替换这段判断 | ID 分配、EventSink、EffectWorker、投影、许可、轮次与 checkpoint。派发决策另开关 | 若同一批未提交事件不可见，视为影子输入不完整，不能切换 |
| [Orca 8a238481](https://github.com/stablyai/orca/tree/8a238481be32889e88b0c8c1abe4bb4049069fea) | 先只读观察 Run，再以固定源码补丁在认领事务内替换就绪或结果关联判断 | 原有 claim、Dispatch 身份、信箱、权限终检和 worker 路由。终端不走聊天判分 | 没有事务入口只做观察，记录所需补丁。不得依赖轮询列表认领 |
| [Paseo 45e16b0b](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c) | 插件持久保存授权委派、效果和问题映射，关联显式报告与原生队列，不复制原生任务库 | 真实会话、工具授权、原生重排、工作流执行器和消息历史 | 缺身份、观察或去重能力须在同一提交补宿主接口。插件单独不可达的路径如实计成本并保留阻塞 |

每一行是要在 AgentKernel 上复现或改进的行为，不能据此声称上游正在发生故障。先从原生路径得到基线，再切换选定职责。L2 另按 K01 至 K08 和三家替换表把全部通用调度决定移入包。表内选择原生路径的说明只保留用户行为、执行手段与强制约束。平台特有的行为需要在该平台真实运行，其他平台独有的能力还要在各自适配器或通用包中交付。不能用脚本假装平台执行。

### T3 Code · 原入口 [6253b6a6](https://github.com/pingdotgg/t3code/tree/6253b6a679585c9931a616c56bdec67407a66060)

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
| HT13 | 02 05 19 | [完成投递](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/Orchestrator.ts#L18675-L18838)、[同命令事件](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/Orchestrator.ts#L5137-L5153)、[回调](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/Orchestrator.ts#L19653-L19714) | 比较输入含尚未提交的本命令事件。原函数可能分配消息号，观察只取输入和原决定。仅 queued 且消息匹配时合批，已启动时保留兄弟结果。父运行、消息或代次错一项，旧回调不得结新批。 |
| HT14 | 07 09 19 | [EventSink](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/EventSink.ts#L1482-L1519)、[EffectOutbox](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/EffectOutbox.ts#L855-L880) | 同命令号重试，停止即使零新事件仍可能产生效果。重启按原生分类终止已随进程失效的动作，仅重排可安全回放项，不用事件数推断空操作。 |
| HT15 | 07 11 15 | [事件窗口与检查点](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/docs/internals/01_architecture.md#L45-L78) | 删旧步骤、游标过期后从持久投影补读。提供方完成而检查点未提交时后续轮次仍等待。会话不能回滚时拒绝且文件无变动。 |
| HT16 | 08 09 12 | [启动复查](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/DelegateLaunches.ts#L813-L859) | checkout 耗时跨过发证点，账号合并、额度或压力变化后重查容量。失效许可不启动，不丢原顺序。 |
| HT17 | 04 12 17 | [远端转发](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/peer/PeerForwarding.ts#L190-L205) | 两调用者使用同一请求号按各自命名空间隔离。测试授权链路上限，远端不支持的待上传附件在派发前明确拒绝。 |

### Orca · 原入口 [e3e8f976](https://github.com/stablyai/orca/tree/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d)

| 用例 | 模块 M | 上游入口与复用 | 需要看见的结果 |
|---|---|---|---|
| HO01 | 02 03 19 | [任务权属](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L30-L85) | Run 只作范围和信箱，Task 对应工作，Dispatch 对应尝试。旧派发不得结算新任务。 |
| HO02 | 09 16 | [终端复用](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L87-L99) | 完成、保活、同终端再派、释放后读取输出和失败重试分开检查。 |
| HO03 | 07 09 | [进程证据](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L215-L227) | 区分已结算、会话休眠和进程确已销毁。超时既不销毁也不证明完成。按[当前释放契约](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/docs/site/content/docs/cli/orchestration.mdx#L219)区分 release_pending 等原生恢复和 release_unknown 先查后用新请求号。稳定效果键不变，借用终端不得随任务释放。 |
| HO04 | 04 10 | [聊天回执](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/src/shared/agent-conversations/agent-conversation-contracts.ts#L127-L144) | 按 requestId 识别独立轮和共享轮。共享轮结束不代表两个人各自拿到了要求的结果。 |
| HO05 | 04 05 | [信箱与群组](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L146-L154) | 只读预览不消耗，同批重放不重复唤醒，群发范围遵守原 Run 和工作树规则。 |
| HO06 | 04 06 | [问题与决策](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L164-L194) | 保留异步提问、恢复等待和阻塞关卡，重复回答幂等，冲突有明确原因。 |
| HO07 | 06 17 | [审批竞争](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/orchestration.mdx#L102-L111) | 人工拒绝与获准协调者的允许同时到达，首个合法决定生效，默认无代批权限。分测远端独立设置与仅人可做的会话级允许。 |
| HO08 | 09 11 | [工作区实例](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/src/shared/worktree/lineage-types.ts#L38-L78) | 相同路径删除重建后，按主机和实例 ID 检查，旧任务无权清理新目录。 |
| HO09 | 08 12 | [远端选址](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/src/cli/skills/guides/orchestration/references/placement-and-remote.md#L83-L136) | 指定电脑离线时不默默转本机。远端仓库映射和后续按派发 ID 路由均核验。 |
| HO10 | 09 16 | [恢复终端](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/model/session-restore.mdx#L31-L47) | 窗口崩溃重新附着与整机重启恢复历史分测。看到历史输出不能推断进程存活。 |
| HO11 | 08 13 | [自动化预检](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/automations.mdx#L44-L58) | 预检命令失败或超时记跳过。预检器外层期限耗尽单列 dispatch_failed。两者均不启动客户端、不消耗模型重试。 |
| HO12 | 17 19 | [插件策略](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/src/main/plugins/hooks/plugin-hook-dispatch.ts#L31-L69) | 沿用前置和后置钩子。前置拒绝不重试，后置观察异常不重复执行。 |
| HO13 | 03 08 17 19 | [原事务认领](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/tasks/task-start-claim.ts#L16-L137)、[插件钩子](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/shared/plugins/contributions/plugin-hook-contribution.ts#L7-L60) | 在只读就绪与实际认领间插入远端预留、审批或熔断。保留原事务终检。钩子异常默认可继续，不能把普通插件当成强制授权点。 |
| HO14 | 02 09 18 | [报告准入](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/workers/reports/worker-report-admission.ts#L10-L93)、[结算](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/dispatch-context/worker-report-settlement.ts#L99-L289) | stopping 拒报，start_unknown 或 stop_unknown 可核实当前进程报告。对未观测提示提交造成的暂定失败或熔断，按宿主条件追加更正。后继已有结果不覆盖，不解除停止屏障。 |
| HO15 | 07 12 | [发送代次](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/remote-owned/remote-placement-send-attempt.test.ts#L23-L45)、[导入事务](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/remote-owned/remote-owned-import.ts#L45-L112) | 同键重传的旧未发送结论不能撤销新预留。坏记录不确认，旧配对记录按宿主规则处理但不得导入新 Run，游标与业务同提交。 |
| HO16 | 04 05 19 | [收件与后续任务](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/docs/site/content/docs/cli/orchestration.mdx#L146-L225) | 默认 check 消费。观察只用 --peek 或只读投影，超过 100 行不能从预览推断已读完。旧版 ack 单测。向结束的 Dispatch 发信可产生新任务，按回执分流，禁止盲重发。 |
| HO17 | 02 04 10 | [聊天判定](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/agent-conversations/agent-conversation-wait-verdict.ts#L20-L144) | 核实调用者、会话、操作号、内容指纹与上下文代次。编辑、换上下文、同文双请求、共享轮和待审批逐项查。轮次结束不保证每个答复可取。 |

### Paseo · 原入口 [45e16b0b](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c)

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
| HP13 | 07 17 19 | [0.22.4 插件契约](https://github.com/getpaseo/paseo/blob/c0accf5796c054f3c5a7efb20db2e85ea9af049e/packages/plugin/src/server/contracts.ts#L12-L82)、[0.23.1](https://github.com/getpaseo/paseo/blob/3f6ccb69c10675b5b45b2ab3b954a612b2707d49/packages/plugin/src/server/contracts.ts#L12-L124)、[当前存储](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/plugin/src/server/contracts.ts#L60-L75) | 老版不能假设 RPC 账号和 dataDir，须另证身份与授权存储路径。新版重载、停用、同 ID 重装后数据可能保留，必须隔离旧授权和待办。 |
| HP14 | 06 17 | [调用身份](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/reference/plugins.md#L5528-L5536)、[工具派发](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/plugins/plugin-process.ts#L1003-L1016) | RPC 默认 daemon.manage，权限列表任一匹配，复合授权另查。用户句柄不得跨请求持有，服务身份不能冒充委托人。订阅中撤权、用户取消后重试均测。 |
| HP15 | 04 05 10 | [高层发送](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/client/src/index.ts#L2028-L2030)、[等待](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/client/src/index.ts#L2118-L2128)、[底层回执](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/client/src/daemon-client-core.ts#L5616-L5625) | send 返回 void，run 按会话等待，底层路由字段可缺。两轮交错、空轮次号、历史跨页时核实入队项与工具调用。交换同一会话的两份有效许可不得结错，缺证据保留未知。 |
| HP16 | 06 17 19 | [钩子边界](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/reference/plugins.md#L2194-L2240)、[预批](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/reference/plugins.md#L2281-L2286) | 分测同机工具互发、计划、语音和预批。不能假设所有请求经过消息或权限钩子。禁用工具和强制归档时不依赖缺失的结束回调。[提交后取消工具](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/reference/plugins.md#L2110-L2148)可能丢返回值，先查原效果。观察用 refresh，显式 reload 会中断当前轮。 |
| HP17 | 07 13 19 | [工作流依赖](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/workflows/README.md#L1-L11)、[队列](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/client/src/index.ts#L874-L889)、[恢复](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/agent-messages/delivery.ts#L1658-L1679) | 记录插件意图后、原生队列受理后分别退出。历史读取失败时原生可能重新排队，观察实际外发，禁止第二个重试者。若需宿主改造才能避免重复，两组均计补丁。 |

**原生去重前还须做三项检查。** A1 与 B 都须计入必要的身份映射和补丁。下列反例追加到原编号，不能只测同一输入反复提交。

- HT03。[EventSink](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/orchestration-v2/EventSink.ts#L1381-L1418)按 commandId 查询已有结果。不同线程或来源复用外部号时映射到不同原生命令，禁止返回其他线程回执。同一业务键换载荷在提交前拒绝。
- HO14。[工作报告结算](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/dispatch-context/worker-report-settlement.ts#L99-L127)可按观察号或状态判重复。对同 Dispatch 两份成功但摘要不同的报告，保留首份、记录冲突，不能把 duplicate 当作内容相同。
- HP14、HP15、P.X02。[消息回执键](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/message-receipts/index.ts#L131-L154)使用接收 Agent 和消息号。[多作者合批](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/agent-messages/delivery.ts#L718-L755)的[账号与权限交集](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/authorization/index.ts#L157-L173)不能替代逐项授权。双账号同文同号映射到不同原生 ID，撤销一方后另一方仍可独立完成。

**HP15 的可信关联。** [现有适配器](../../integrations/paseo/adapter.mjs#L23-L62)把 attempt 和 grant 放进提示，回报时检查 agent 身份与当前许可。[工具上下文](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/plugin/src/server/agent-tools.ts#L6-L11)及[会话字段](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/plugin/src/server/lifecycle.ts#L190-L209)不能独立证明报告源自哪条入队项。宿主须在可信通道内绑定入队号、实际调用、委派和产物摘要，按该映射校验每份结果。单项隔离执行可作对照，不能替代同一会话双委派。无法取得绑定时需计入宿主补丁，仍无法证明则该专项不通过。

另将 [Paseo 原生子任务权限](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/orchestration.md#L140-L151) 并入 M02.3，将 [Orca 主机列表的可见范围](https://github.com/stablyai/orca/blob/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d/docs/site/content/docs/cli/reference.mdx#L254-L272) 并入 M12.2。三家均单列支持、只读、需宿主配合、当前无法完成四种能力，禁止以伪造回执填补能力缺口。
