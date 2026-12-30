# AgentKernel v2 开发与验证记录

**G1、G1R、三家 G6a、Paseo G2a 首路径和 G3 当期要求通过。G2 首条真实协作与 G4 当期要求通过。G6b 的三家指定 L1 职责通过。[G5 的逐项观察](g5.tsv)已登记，临时库的具名决定待答。G7 准备并行，G6c 尚未开始。** [阶段清单](stages.tsv)按主案依赖关系排序。参见 [Paseo 九项核对](paseo.tsv)和 [G3 的同包复验](#g3-exit)。

[G1 候选 d5667ee](https://github.com/xxwtiancai/AgentKernel/actions/runs/52790373153) 在 [Node 18](d5667ee/18.20.8/) 和 [Node 24](d5667ee/24.14.0/) 各通过 135 项 SDK 测试、11 项判分器检查和 7 项来源检查，零跳过。包含断联后确认停止、同名新成员不能继承原结果的[失败后复验](https://github.com/xxwtiancai/AgentKernel/actions/runs/52790024771)。[嵌入检查](https://github.com/xxwtiancai/AgentKernel/actions/runs/52790443925)通过。两端包 `agentkernel-scheduler-0.2.0-g1.5.tgz` 的 SHA-256 均为 `1c6dadd424501112505322073beca54ec2bb7a4a01e41a0f22a8dcd2ae00d446`。G1 仅签收主案第 5 节的当期要求。

G1 退出时的 [B0 配对](d5667ee/24.14.0/candidate.jsonl)中，Node 24 原生 4 行，接入 6 行。六次首个成功输入原生 0.069 至 0.118 ms，接入 5.905 至 6.195 ms。进程峰值内存原生 45,024 至 45,212 KiB，接入 48,392 至 48,928 KiB。仅为同一批小函数的实际开销。

设计基线为 [3efcb0d](https://github.com/xxwtiancai/AgentKernel/tree/3efcb0dbcdc013af8b4b098a7b71d618d60f7fde)。用户已授权在本仓开发分支执行 G1 至 G8。原方案中的授权状态仅描述当时的设计阶段。执行顺序与退出条件沿用[主案第 5 节](../../../../roadmap/prd-agentkernel-v2.md)和[验证规范](../../../../roadmap/test-spec-agentkernel-v2.md)。不合并主分支，不公开发布，不进入 G9。

[需求索引](requirements.tsv)原样保留 G0-04 的 1,010 个编号。SHA-256 为 `ef92087b5ebfae26dbdc60a735796fe37d1aa3cd273471ade915b70a1262d696`。文件内行号相对设计基线。以[入口总账](../../coverage/README.md)及其子清单为完整范围。索引含阶段、实验及反例，不能作完成率分母。后续证据按同一编号追加到[决策记录](decisions.tsv)及下表。

## G1 已运行的证据

| 需求 | 入口和观察 | 证据边界 |
| --- | --- | --- |
| OR01、OR02、M03.1、M06.1 | [冻结输入与预期](../../../../../tests/origin/cases.mjs)覆盖两个前置、进度、答复与最后依赖倒序、重复两次及冲突。判分器先拒绝十种损坏记录，再对每次输入检查就绪状态、累计推进、答复及处理结果 | E1。三种次序每条均只就绪一次。原版 Orca 的 SQL 和真实进程由后续阶段验证 |
| M01.1 至 M01.5、B0、B1 短例 | [空项目](../../../../../.github/workflows/coordination.yml)离线安装 tgz，执行 JS、编译后的 TS、旧例、[业务函数](../../../../../tests/cost/business.mjs)及错误分支。新 [6 行入口](../../../../../tests/cost/candidate.mjs)和[原生 4 行](../../../../../tests/cost/native.mjs)均含导入和括号 | E2 仅限进程内运行。串行多 2 行，不建议为这两次调用迁移。复杂 B1 的 25% 门槛未判 |
| M02.1 至 M02.5、K01、F02、F11 | [成员与会话](../../../../../tests/sdk/v2-membership.test.mjs)、[执行实例](../../../../../tests/sdk/v2-authority.test.mjs)、[调用授权](../../../../../tests/sdk/v2-domain.test.mjs)。变更版本、身份、实例、策略、参数、授权后重检 | E1。用例中的身份事实由测试输入提供，真实宿主鉴权另验 |
| R01、R03、R04、R08、F14、F15 | [决策](../../../../../tests/sdk/v2-domain.test.mjs)和[团队](../../../../../tests/sdk/v2-team.test.mjs)。按父组交错，单槽让位，按问题号回复，授权交接。单独选任务不访问消息，只判投递不读队列。技术成功与业务裁决分开 | E1 和内存入口 E2。执行回执没有替代进程退出证据 |
| M01.2、M01.3、M01.5、F05、F06 | [组合](../../../../../tests/sdk/v2-run.test.mjs)、[重试](../../../../../tests/sdk/v2-retry.test.mjs)、[会话核对](../../../../../tests/sdk/v2-runtime-boundary.test.mjs)。取消观察者、停止任务和会话结果不明分别处理 | E2 进程内。确认重试沿用任务号。会话缺结果时禁止重派，按任务、尝试与许可核对 |
| M20.5、F18 | [线协议样本](../../../../../tests/sdk/v2-wire.test.mjs)和[判分反例](../../../../../tests/origin/judge.test.mjs)。业务函数另验漏调用、额外调用、参数错误、错配、全拒绝、全未知和吞错 | E1。其他语言、真实平台和完整故障矩阵仍待验 |

## 来源对照

路线 A、B 共用[一份抽取](../../../../../tests/origin/orca.mjs)。保留 Orca [8a238481](https://github.com/stablyai/orca/tree/8a238481be32889e88b0c8c1abe4bb4049069fea) 的同 Run 前置核验、pending 扫描、全部依赖完成、最后关卡释放和首答生效，保留[MIT 署名](../../../../../tests/origin/ORCA-LICENSE.txt)。原路径、符号、声明和文件摘要见[来源表](../source-reuse.tsv)。内存 Map 替代 SQL 及保存点，只比较串行判断。未知关卡抛出 RangeError，原生查询可返回 undefined。原生状态更新、活动 Dispatch 与受监管 worker 的限制不在抽取范围。升级须重核调用方、表条件与上游关卡测试。

路线 C 的 [v1 入口](../../../../../tests/origin/legacy.mjs)先启动，再挂起等待两个子任务和问题。对照说明它能正确恢复，另有[两个原反例](../../../../../tests/origin/legacy.test.mjs)证明缺少首次启动前的关卡，且资格变化时新事件携带相同答复可以启动无关工作。保留 v1 语义。[v2](../../../../../tests/origin/managed.mjs)由原图和 plan 处理等待、派发与交接，增加独立关卡、人工阻塞、版本化裁决、可信来源绑定和推进前去重。正式包未引入 Orca 运行库。A、B 的存储代价和三家维护成本仍未知。此例不足以改变路线选择。

## 产物与复核

[25a424e 的 Actions](https://github.com/xxwtiancai/AgentKernel/actions/runs/52789561370) 产出 `agentkernel-scheduler-0.2.0-g1.4.tgz`。两端离线安装的包 SHA-256 都是 `a6508251b0082cd0beb2c2340b5e38270aad925f3b3d25d0332f6834b07ff725`。原始结果分 [Node 18](25a424e/18.20.8/) 和 [Node 24](25a424e/24.14.0/)。每端 133 项 SDK 测试，0 跳过。另有 11 项来源判分器自检、7 项来源案例。按提交定位的原生对照和判分输入取自 78024f6。两端分别使用 6 轮来源轨迹和 6 对 B0 交替实测。未调用模型，未增加常驻服务。

B0 每个进程按固定顺序执行两项成功输入和两种失败输入。计时从调用到结果，不含导入和进程启动。首项包含冷启动开销。Node 24 第一项的六次调用，原生为 0.085 至 0.123 ms，接入为 7.849 至 10.994 ms。进程峰值内存含观察器，原生 45,032 至 45,084 KiB，接入 48,540 至 48,796 KiB。候选每次创建团队、登记和结算两个任务。短例有额外开销。详见[全部观测](25a424e/24.14.0/candidate.jsonl)。来源轨迹共用进程且断言开销不等，不据此判断快慢。无模型、真实宿主或完整 B1 成本结论。

仅在免费 GitHub Actions 执行构建、安装、服务、客户端、测试和实验。复验时将候选的确切提交推到本仓获准的 `codex/v2-*` 开发分支。核实运行的 head SHA，核对 `SHA256SUMS` 和归档包，再读同次的 controls、sources、sdk、origin、managed、native 和 candidate。另在该分支触发 ci.yml 和 embed.yml。失败记录保留，不能跨版本拼成绩。

## 未闭合的分母

三家原入口族 OR 13、PA 14、TC 14，实际逐分支分母未知，三家获证完整替换均为 0。未分类总数未知。[U01 至 U03](../../coverage/README.md) 仍缺主版授权目录、组织部署及设备能力、全量入口反查。本阶段没有关闭完整 M 项、平台专项或项目总案例。G8 全量结果仍为 M 0/100、HT 0/17、HO 0/17、HP 0/17、平台 X 0/32、P 0/63、E 0/162、U 0/224。目录子断言另验。K、V、完整迁移与回退、真实模型协作和跨语言分发均未签收。各组独立计数。

## G1R 和 G6a 的首次运行

[通用 CI](https://github.com/xxwtiancai/AgentKernel/actions/runs/52790398840) 与 G1 同提交通过。G1R 和 G6a 的开发工作树使用 `codex/v2-recovery`。从 [e0ab169](https://github.com/xxwtiancai/AgentKernel/actions/runs/52792307422) 安装的包在 Node 24.14.0、SQLite 3.51.2 下通过 18 项存储检查，包括内层保存点、外层提交与回滚、C01 交接和停止、R10、R11、三个子进程中断。包摘要为 `6d7fe5b5f0566f286ea940dac873f414a2ef99286a8c1d1869aa33b41d936fbe`。独立判分、全部故障边界和跨权限重验另计。

[三家预检 816d8f9](https://github.com/xxwtiancai/AgentKernel/actions/runs/52791926410)固定使用 G1 的 d5667ee 产物。下表只计实际跑到的原生模块。三家未切换决策权，未触发真实模型。U01 至 U03 保留。

| 固定宿主 | 独立观察 | 仍未核对 |
| --- | --- | --- |
| [Paseo](816d8f9/paseo/) | PA03 生产 SQLite 队列，无旁路和旁路各 13 次变更，摘要相同。先等待，解除后选择 M1，重复认领为空 | [完整 daemon、实际权限与外发](../../../../../integrations/paseo/preflight/README.md) |
| [Orca](816d8f9/orca/) | OR01、OR02 和 OR04 真实编排库，两种顺序各一份 Dispatch。未读进度仍在，观察器不额外分配标识 | [终端、CLI、配对端和物理执行](../../../../../integrations/orca/preflight/README.md) |
| [T3 Code](816d8f9/t3code/) | 原生 wake-policy 测试，投递认领一致。两侧各一次分配，一次 offer，SQLite 变更从 320 到 329 | [该用例停用了 EffectWorker，未证明实际外发](../../../../../integrations/t3code/preflight/README.md) |

## G1R 退出检查

[bffb423](https://github.com/xxwtiancai/AgentKernel/actions/runs/52794079871) 对应 `agentkernel-scheduler-0.2.0-g1r.4.tgz`，两个安装包的 SHA-256 均为 `05b28ac5be64ee05ae6573bbf67ed7b515f2577e52f4550902811a11529639bf`。[Node 18.20.8](bffb423/18.20.8/) 与 [Node 24.14.0](bffb423/24.14.0/) 各通过 135 项 SDK 检查。Node 24 另通过 60 项存储检查、JS 严格类型检查和独立 TS 消费。参见[存储用法](../../../../api/sqlite.md)。

- M04、M07、M18 在真实文件中保存问题与本地名称、业务键与回执。进程结束后从原编号取回。未决结果不自动重做，人工证据须绑定原尝试和许可。
- M05、M09、M17 由原生外层事务提交，认领时复查执行实例、代次、停止与有效期。用另一连接读取外层回滚和失败后的原状态。R10 与 R11 分别核对断联和停止迟报。迟报历史单独保存，停止后不能重送未知通知。
- C01 七步交接和 C04 首条派发至通知路径见[存储流水](bffb423/24.14.0/storage.tap)。七处中断分别测试可查询与可去重的四种组合，每种三次，共 84 次 SIGKILL，另有 12 次未中断对照。96 份外部记录各有一次工作和一次通知。6 份在去重有效期内重传了原通知，接收方只应用一次。失联查空不触发重派，证据不足时列出人工核对项。
- 外部接收者为隔离 IPC 测试进程。仅评价本机 SQLite 和已列路径。进度流历史、异常对象和用户函数的局部变量不跨进程恢复。多库、网络分区、全动作矩阵和真实平台仍需各自取证。

## G6a 扩展预检

[Paseo PA09](https://github.com/xxwtiancai/AgentKernel/actions/runs/52793485151) 使用真实 daemon 与 WebSocket，对同一暂停计划的两个副本执行查询、恢复、暂停、重复暂停。[两组结果](fe85c95/paseo/)一致。历史计数及最终队列状态不足以排除执行边界上的临时调用，后续复核见下。

[T3 的原生执行器](https://github.com/xxwtiancai/AgentKernel/actions/runs/52795736218) 分别运行原版、加观测点的原生和只读旁路。两个有记录的组各生成一个事件号，一次认领和一次清理，仍被历史引用的附件内容不变，另一份实际从临时目录删除。第二次取待办为零。[独立读回](1efb53e/t3code/)仅覆盖该工作项。没有证据证明客户端或模型已执行。

[Orca 服务](https://github.com/xxwtiancai/AgentKernel/actions/runs/52795736168)使用原生处理器和独立文件数据库。两侧的[七步记录](1efb53e/orca/)都拒绝未就绪和重复派发。各有一次上下文派发、两次标识分配、零次终端提示。该入口要求禁用注入。未验证 CLI 登录、终端输入和远端设备。

[PA09 加测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52796303867)先跑未改宿主，再用独立副本验证临时分配和写入观测。正对照运行一次手动触发并在调用提供方前拒绝，命中队列、分配、创建和运行观测点。[原生与只读两组](8a54061/paseo/)均只命中 active、paused 两次计划写入。两组均未创建 Agent。Paseo G6a 的首个入口据此通过，G2a 仍须补 HP13 至 HP17 和 P.X01、03、04、07。

T3 的附件清理与 TC07 的完成投递是两个不同入口。后者的原生 continuation 实际消费与接收已独立复核，见下文。三家首个入口的原生路径在各自范围内已满足同能需求，A1 等于 A0，新增分母为零，不计算 25% 收益。

## G6a 收口与 G2a 进展

[T3 TC07](https://github.com/xxwtiancai/AgentKernel/actions/runs/52797752205) 检查同一个完成事件。两侧分别一次标识分配、一次 offer、一次接收、一次派发。相同父运行、代次、任务和消息绑定持久化到父线程，[读回](67284f8/t3code/)各增加一条消息和一条排队运行。结合 PA09 和 OR01、OR04，三家首入口通过。此处没有声称提供方已接收或平台已被替换。

[原生归档修复](https://github.com/xxwtiancai/AgentKernel/actions/runs/52796714715)与[双 SDK 复验](https://github.com/xxwtiancai/AgentKernel/actions/runs/52796721484)在 313f767 通过。修复了第三方声明指向未打包许可证的问题。更新版私有包 `agentkernel-scheduler-0.2.0-g1r.5.tgz` SHA-256 为 `ed43437289169ab2ea58db528e9a63cc6a1e8040a064a8317a3941b5f3472195`。已执行的主版宿主对照继续使用原先冻结的 g1r.4。两个版本分开记账。

| 要求 | 当前结果 | 限制 |
| --- | --- | --- |
| HP13、HP14 | [受限操作员](https://github.com/xxwtiancai/AgentKernel/actions/runs/52798345009)通过真实 WebSocket 调用原生和插件暂停，两组[各写一次](18f5e71/paseo/plugin/)。断联、重载、重启后找到未决项，撤权后订阅关闭，两个入口均拒绝 | 重装使用新安装目录。原目录复用、旧版本兼容另验 |
| HP15 | [7 项契约](https://github.com/xxwtiancai/AgentKernel/actions/runs/52798702359)覆盖同会话双账号同号、交换整套合法编号、产物字节错配、失权、重启、交接和停止。[初版](2c02f48/)的随机消息号与队列号不同，已改为共用[原生消息号](05f4cc8/) | E2。受信调用记录由测试提供。仍须让主版真实工具执行端提供逐项来源并由独立观察方取证 |
| HP17、P.X03、P.X04 | [SIGKILL 重开](https://github.com/xxwtiancai/AgentKernel/actions/runs/52798344360)覆盖入队前、保存后、取消项与其他输入共存、写入后回执失败。[实际队列](18f5e71/paseo/receipts/)保留合法消息的原顺序。14 天保留边界保留未决项 | 独立文件接收者。未测用户编辑竞争的所有变体 |
| P.X01 | [固定版 Codex 0.180.0 会话](https://github.com/xxwtiancai/AgentKernel/actions/runs/52798933066)建立后中断，原生和接入两组均保留[同一个工作区实例](35e6d83/paseo/)。同键改参冲突，未知未重做 | 没有向模型发请求 |

[强原生对照](https://github.com/xxwtiancai/AgentKernel/actions/runs/52798612217)对首次故障使用相同接收端。直接重提实际写了两次，原生 beforeDispatch 保留 pending 和接入组均写了一次。[三组流水](2c211d2/paseo/)分别保留。这项故障结果持平，不能用直接重提计算可靠性改善。未计算完整 B2 成本。

下一项是 HP15 的来源验证。固定版插件的回调只有接收者和工具参数。宿主必须先按实际入队子集、执行实例、工具调用和独立产物建立关联。不得用最后一条文本、批次首项或调用方自行上报的编号代替。不能证明的组合保持未知。G2 和 G3 仍等待 G2a。

[权限路径](https://github.com/xxwtiancai/AgentKernel/actions/runs/52799540918)在固定版 Paseo 的真实授权、调用者策略和工具目录上检查了 P.X07 和 HP16 的部分条件。[读取记录](29666c4/paseo/)只显示子项和孙项。准许指定子项，具名人工项由人拒绝。合成调用主体、受控审批要求和内建权限判断只能支持模块结论。实际提供方是否收到批准仍需另验。

[8 项回报验证](https://github.com/xxwtiancai/AgentKernel/actions/runs/52800525353)包含 [Codex 原始输入与调用约束](1b60e6e/paseo-reports.tap)。只接受同实例、同线程、同轮次的一条受管输入。合批、多输入、缺号、不同轮次、工具名或参数错配不得推进。测试明确构造提供方字段，只证明处理这些输入的行为，不证明真实客户端发出了这些字段。

[HP13 原路径重装](https://github.com/xxwtiancai/AgentKernel/actions/runs/52801486692)改用宿主设置保存安装代次。[实测](a516d10/paseo/)在同目录重装、不同目录重装和回写旧代次时均拒绝旧操作，重载及停用再启用保留当前代次。旧记录仍在，第二个安装未继承它们的控制权。

[单条真实输入](https://github.com/xxwtiancai/AgentKernel/actions/runs/52802203916)在隔离网络中走过固定版 Paseo 和 Codex 0.180.0。原版入队有号，原始 userMessage.clientId 为空。[补丁](../../../../../integrations/paseo/managed/codex-input/forward.patch)保留已有消息号，[原始事件](04be193/paseo/forwarded.json)与入队回执、线程、进程、轮次匹配。两组都被回环拒绝器拒绝一次。只计 E3 输入关联，不计工具调用或模型成果。

[旧版 HP13 验证](https://github.com/xxwtiancai/AgentKernel/actions/runs/52804291467)与主版分开。0.22.4 的插件只取得服务句柄。身份不明时不允许写入。核验本机所有者连接的[受限桥接](1d1e7ae/paseo/)与直接调用各暂停一次。重启后原句柄保留，受限 IPC 和普通回环连接均不能替代所有者。

[P.X03 加测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52804063585)在进程中断前保留暂停的队列。恢复后按原凭据撤回取消项，随后插入新输入。独立收件记录只含 keep-a、keep-b、new，顺序相同。已派发项的编辑未覆盖原草稿。[归档](e5b1388/paseo/)使用原生队列与固定版编辑函数，未验证渲染界面。

U03 另有 [P31 反查](u03/p31.md)。客户端来源多出 11 个需逐项核对的操作，服务端授权未证实，没有静默改动原清单。

## G2a 复验与尚未满足的条件

[Paseo 首路径清单](paseo.tsv)按主案所列的九个编号追踪主版本与兼容样本。完整的专项和后续变体仍以[冻结清单](../../coverage/paseo.md)为准。

| 入口 | 判定依据 | 限制与代价 |
| --- | --- | --- |
| [P.X01](https://github.com/xxwtiancai/AgentKernel/actions/runs/52806869572) | [三对独立重复](8c687df/paseo/)分别覆盖正常重开、目录创建中断和真实 Codex 会话建立后中断。两个故障点的两侧均保留原实例和未知状态，重放返回失败 | 正常组没有中断。未运行模型，未重建会话 |
| [HP17、P.X03、P.X04、R08](https://github.com/xxwtiancai/AgentKernel/actions/runs/52807366264) | [三组各三轮](bad3080/paseo/)进程中断，独立文件接收端跨交接和停止共记录 54 次调用。第二项先送给原负责人，第一项改送继任者。停止未确认时未重发，迟报只归档一次 | 回调数据由实验生成。补强原生组和接入组外部效果持平。含其他故障的整轮分别为 1.42、1.37、1.38 秒与 1.58、1.52、3.61 秒 |
| [HP15 来源复用](https://github.com/xxwtiancai/AgentKernel/actions/runs/52807550379) | [Orca 原函数和正式入口](dbcc81c/)共用同一组事实。先交接、先回报和停止三种顺序共 31 步。只读复演零写入，结果与正式决定一致 | Orca 的抽取只判进程和停止。调用方仍需验证委派、回调及产物，不能从抽取推算原生完整成本 |
| [HP16、P.X07](https://github.com/xxwtiancai/AgentKernel/actions/runs/52807936664) | [真实设备和 MCP 通道](423d977/paseo/)均只显示后代请求。原生允许 Agent 代答的计划在接入后仍待具名设备处理。撤权后拒绝，恢复后拒绝决定同步到实际会话，关闭后旧令牌返回 401 | 宿主测试主动触发计划审批，设备由自动化操作，无推理及真人意愿证据 |

HP15 的单线程试验依次遇到[零请求超时](844af10/paseo/)、[启动新轮时拒绝环境变更](a143e5b/paseo/)和[答案错误](304edc7/paseo/)。[第三轮](https://github.com/xxwtiancai/AgentKernel/actions/runs/52806255569)的回环控制先收到一次拒绝。随后四次 Qwen 推理共 1,240 输入和 72 输出 token。同一 Codex 线程发出两次不同的工具调用，第一份结果未命中预先固定的答案。该轮失败。后续保留原始两份数据与预期，调整说明并增加真实设备、普通聊天、重启和倒序收取。

另有[独立反例](https://github.com/xxwtiancai/AgentKernel/actions/runs/52806550807)在没有原始正文时仍能绑定。现要求提供方输入的唯一文本与持久指令逐字节匹配。[修复复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52806869421)的 8 项均通过，加入只读复演后为 9 项。实际宿主上的新接收路径仍须独立核对。

### 账号、工具与安装代次

[具名审批复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52808424408)的[双侧记录](b7ea869/paseo/)显示，原生父 Agent 可以代答。受管路径阻止了父 Agent、未被指派的所有者和自动允许规则，自动拒绝仍生效。设备撤权后仍待答。两个额外的策略会话只在受管侧运行，所以两组总时长不可比。

[安装尝试](https://github.com/xxwtiancai/AgentKernel/actions/runs/52808312548)暴露了插件根目录模块限制。改用服务端目录后，[受限双账号](https://github.com/xxwtiancai/AgentKernel/actions/runs/52808843322)在同一 Codex 线程上完成两次审查，中间穿插普通对话。[原始工具与请求计量](00368cc/paseo/)共 5 次请求、1,838 个输入和 111 个输出 token。两个答案命中原预期。首次错误未从记录中删除。

[02fb071](https://github.com/xxwtiancai/AgentKernel/actions/runs/52809585502)以 Qwen3 4B Instruct 2507 Q4_K_M 完成 5 次请求、1,830 个输入和 107 个输出 token。[设备记录](02fb071/paseo/device/)中，同一条委派前后各拒绝一次其他账号的同号重提。普通聊天无工具调用。插件重装未继承原授权。判分器拒绝 60 个输入，其中 2 个是并行合入时重复的变体，按 58 个不同变体计。后续已去重。[安装包验证](https://github.com/xxwtiancai/AgentKernel/actions/runs/52809587079)另有替换产物及旧安装的反例。

[忙碌收件箱](https://github.com/xxwtiancai/AgentKernel/actions/runs/52809585371)的[三轮记录](02fb071/paseo/queue/)中，原生将六个输入合成一批。修改后普通输入保持顺序，两项受管任务分别单发，另一个收件人的整批不变。两名收件人合计从 2 批增加到 5 批。主版宿主分组补丁增加 11 行，删除 5 行。同样的补丁由需要此语义的原生和接入路径分别计费。

以上只证明单客户端和宿主首路径。02fb071 在新请求期间记录安装作用域，无法证明队列在重启后独立恢复。后续核验[已受理任务的重启与交接](../../../../../integrations/paseo/managed/review/README.md)，包括真实设备收到的通知。G2 与 G3 的前置条件仍按主案判定。

[792353f](https://github.com/xxwtiancai/AgentKernel/actions/runs/52811362096) 通过[队列中断子试验](792353f/paseo/)，整轮失败。三次均在原生队列持久化后杀掉守护进程。重启后没有任何客户端重提，原账号和消息号匹配，Codex 各收到一次，回环拒绝器各收到一次，原队列清空。真实模型部分的第一个样本完成 5 次请求并收取第二份报告。随后已撤权设备查询收件箱收到 access_denied，测试错误地预期空列表。与[先一轮故障](2f749ee/paseo/)处于同一边界。修复时分别要求无权限拒绝和非收件人不可见，没有放宽宿主授权。

### 局部实测成本

下表逐次列出 Linux 进程运行时间和三轮中最高的进程峰值内存。创建场景含启动、重开与退出。忙碌收件箱使用相同的输入、不同的分组语义。这些样本未做完整 B2 同能配对，不计算端到端速度或迁移收益。

| 入口 | 原生秒数 | 接入或补丁秒数 | 原生与接入的最高峰值内存 KiB |
| --- | --- | --- | --- |
| [P.X01 正常创建](8c687df/paseo/) | 7.54、6.47、6.30 | 6.25、6.22、6.39 | 502,372 与 435,028 |
| [P.X01 目录中断](8c687df/paseo/) | 6.59、6.61、6.48 | 6.55、6.61、6.71 | 435,416 与 427,668 |
| [P.X01 提供方中断](8c687df/paseo/) | 7.01、7.11、8.15 | 7.22、7.11、7.08 | 441,792 与 436,312 |
| [HP15 忙碌队列](02fb071/paseo/queue/) | 0.62、0.62、0.63 | 0.76、0.75、0.74 | 144,776 与 143,972 |

忙碌队列为隔离受管项新增派发批次，三次都更慢。P.X01 工作区中断第三次也更慢。两类结果都保留。申请代答的[同负载设备组](423d977/paseo/)只有一次直接对照，原生 5.26 秒、569,088 KiB，受管 4.59 秒、533,312 KiB。后续增加策略检查的组不能拼入该对照。

<a id="g2a-exit"></a>

## G2a 首路径验收

[f9dc43c 的 Actions](https://github.com/xxwtiancai/AgentKernel/actions/runs/52811764293) 从私有包解压安装插件。三次独立入队后中断均无需重提，提供方各收到一次，队列清空，模型端点由拒绝器替代。[随后三轮 Qwen3 4B Instruct 2507 Q4_K_M](f9dc43c/paseo/) 每轮使用新的设备、目录和会话，分别在收取前和结果入库后终止真实守护进程。旧负责人不能再收取或停止，继任者每轮只收到 T1、T0 各一条。派发前已停止的第三项无执行尝试。具名答复、重放和冲突、撤权与重装均核对了真实入口。

| 样本 | 推理请求 | 输入与输出 token | 秒 | 峰值内存 KiB |
| --- | --- | --- | --- | --- |
| [1](f9dc43c/paseo/trial-1/) | 5 | 1,862 与 123 | 45.82 | 7,280,500 |
| [2](f9dc43c/paseo/trial-2/) | 5 | 1,830 与 107 | 44.12 | 7,280,296 |
| [3](f9dc43c/paseo/trial-3/) | 5 | 1,836 与 110 | 45.17 | 7,280,768 |

判分器拒绝 68 项破坏。三轮的 6 次真实工具调用合计 15 次模型请求、5,528 个输入及 340 个输出 token。归档 `ak-review-0.2.0-g2a.1.tar.gz` 的 SHA-256 为 `2186c2031db8fda287e1339506a6985e98f168db514e341d2e7efdc9c68d0515`。配合 [G1R.5 SDK 的安装和契约](https://github.com/xxwtiancai/AgentKernel/actions/runs/52811764452)、[通用 CI](https://github.com/xxwtiancai/AgentKernel/actions/runs/52811859218)与[嵌入验证](https://github.com/xxwtiancai/AgentKernel/actions/runs/52811868714)通过。插件仍依赖固定宿主补丁。本项是单个 Codex 客户端的 E3，不能抵扣双客户端协作、端到端成本或平台接管。

[U01 原版目录实测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52812945778)没有加载 AgentKernel。对照[冻结的 71 个名称](ec57663/paseo/visibility.jsonl)，本机所有者通道列出 40 项。所有者和受限设备创建的 Agent 各列出 47 项。修改提供方策略后，已启动者仍为 47 项，新建者为 46 项。再关闭计划组后为 35 项。没有调用任何工具。仅证明临时实例能发现的目录，设备能力、真实执行与远端授权仍未决。

## G2 双客户端与 G3 通信恢复

[历史分组任务](4211797/paseo/grouping.json)已用旧版 0.22.4 和主版的 36 个单项输入校准。旧版正确 34 项，主版 36 项。上游修复不计入 AgentKernel 收益。模型给出的表达式只按限定文法解释，不执行模型返回的任意脚本。

- [第一次](c3e6803/paseo/pair/)读取 Claude Code 的 PID 过早，后改为等待宿主报告进程启动。[第二次](5d06be8/paseo/)核实了客户端身份，但计量器拒绝了连接检查。[独立拒绝器](c48d85c/paseo/routes.json)识别到 HEAD 根路径探测和随后的 POST。只有根路径、无查询且无正文的 HEAD 可在本地单独拒绝，不转发给模型，不计推理。
- [首次两端均有用量的运行](https://github.com/xxwtiancai/AgentKernel/actions/runs/52818699821)使用同一 Paseo 0.23.1 守护进程的 Codex 0.180.0 与 Claude Code 2.1.150，均由 Qwen3 4B Instruct 2507 Q4_K_M 提供推理。[记录](2aa36db/paseo/pair.json)中两端各一次调用，共 572 输入及 37 输出 token。提案只调整了顺序，仍错两项，审查反例无效。该次失败。已加载正式插件，消息由真实设备直接调用原生发送。两条会话间传递内容仍由试验控制器负责，未完成受管组对照、真实仓库编辑和整套协作。
- [G2a 再验](https://github.com/xxwtiancai/AgentKernel/actions/runs/52816739408)先回放 52815729187，后[重新测量三组](2b52aae/paseo/)。同一消息的输入事件可早于 RPC 回复。两者必须在同一次发送与其结果之间各出现一次，均独立核对 PID、线程、轮次与消息号。72 处破坏被拒绝。

[初始重放核对](g3-replay.tsv)以 [4e42317](4e42317/) 为时间截面，逐项保留七步交接、十六个跨宿主用例与 R01 至 R12。重叠场景不相加。后续版本另存证据。

[90f71e9 的安装包](https://github.com/xxwtiancai/AgentKernel/actions/runs/52819499861)与[PostgreSQL 作业](https://github.com/xxwtiancai/AgentKernel/actions/runs/52819499701)的原始 tgz 字节一致。版本 0.2.0-g3.6，SHA-256 为 `e7d1bce1e9f29f48f65981994e181d016339862f985a2a88c3fa6f79ac343028`。Node 18 与 24 分别通过 [163](90f71e9/18.20.8/sdk.tap) 与 [165](90f71e9/24.14.0/sdk.tap) 项 SDK 验证。独立审查后的 OR07 修复要求资源来源可达，使用 1,440 组双节点和 540 组三节点与原版 Orca 决策核对。OR08 选批按优先级，批内按到达顺序，隐藏项不能复用可见信件的位置。

- [SQLite 的 67 项实测](90f71e9/24.14.0/storage.tap)包括同库跨域争位、宿主回滚、停止后的迟报键冲突与 R07。60 和 70 两次重开均未重试，100 时零容量仍不派发，有空位时只认领一个新尝试。旧的迟报不能用同一号改写正文、结算另一任务或变成普通信件。反向依赖的两进程测试在 Node 24 的 SDK 组。
- [PostgreSQL 17.12 七项实测](90f71e9/postgres/postgres.tap)使用无网络的服务进程与 Unix 套接字。测试适配器使用 runner 已有的 [libpq 参数绑定](https://www.postgresql.org/docs/17/libpq-exec.html)。双进程跨域争一位只有一次外部写入。确认退出前保留占用，事务写入失败时整组回滚，迟报保留原命令号。
- [R12、M05.3](90f71e9/24.14.0/sdk.tap)的双向订阅收到两项成功后仅发起一次通知轮，通知轮本身不触发反向通知。真实问题和具名关卡不被代答。另验 SQLite 重开后撤销与多名订阅者分组。完整多端恢复与故障矩阵尚未验收。

### 历史分组任务的真实双客户端对照

[1d5afa0](https://github.com/xxwtiancai/AgentKernel/actions/runs/52819641020) 的提案满足 36 项，审查用例无效，整轮失败。此后增加了对 SDK 前缀、完整输入、附加历史和工具使用的约束，修订审查说明，保留全部判分输入与原始缺陷。[第一次完整通过](https://github.com/xxwtiancai/AgentKernel/actions/runs/52820754572)的[历史任务记录](5a1dfaf/paseo/)使用原生发送。该记录用来校准下一次配对的判分器，未用作模型输入。

[daac971 的配对](https://github.com/xxwtiancai/AgentKernel/actions/runs/52821860440)分别用独立设备和进程执行。原生组和接入组均为同一 Paseo 0.23.1、Codex 0.180.0 与 Claude Code 2.1.150，由 Ollama 0.40.26 上的 Qwen3 4B Instruct 2507 Q4_K_M 提供推理。两份提案均通过 36 项。两份审查消息内容不同，均令原版产生一组、修改后产生两组。另有[队列对照](https://github.com/xxwtiancai/AgentKernel/actions/runs/52821860441)和[单客户端复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52821860328)。

| 入口 | 输入与输出 token | 耗时 | 峰值内存 KiB | 调度来源 |
| --- | --- | --- | --- | --- |
| [原生发送](daac971/paseo/native/pair.json) | 632 与 50 | 35.14 秒 | 7,336,204 | 用户连接直接提交，原生队列派发 |
| [接入](daac971/paseo/managed/pair.json) | 635 与 51 | 35.35 秒 | 7,336,572 | 共享域提交，插件按发送者身份执行，原生派发点认领，按实际调用结算两次 |

[比较器](../../../../../integrations/paseo/collaboration/compare.mjs)独立检查提案、回归用例、工具限制、输入输出和服务端计量。此样本接入侧用时和 token 略高。这里的宿主版本相同，0.22.4 只提供历史缺陷输入。未据此判定跨版本收益、完整 B2、L2 接管或双端官方模型能力。

### 持久化、投影和收件箱

[2038871](2038871/)在[真实 SQLite](https://github.com/xxwtiancai/AgentKernel/actions/runs/52821099125)复验 R02、R04、R05、R06、R09 与跨宿主 08、13、15。修复了缺少问题号却建议投递及旧尝试迟报没有单独归档的问题。[PostgreSQL 三域竞争](https://github.com/xxwtiancai/AgentKernel/actions/runs/52821099094)在第二域获得名额后重放第一域的旧释放，第三域仍不能抢位。故障测试三轮分别记录接收端效果。

[6db6b0a](https://github.com/xxwtiancai/AgentKernel/actions/runs/52822165191)通过[只读重放与投影修复](6db6b0a/24.14.0/storage.tap)。游标断档从已提交的权威状态重建。宿主提供独立水位。回退旧数据库后不得拿同一份备份自证安全。

[3a7c17b](https://github.com/xxwtiancai/AgentKernel/actions/runs/52823420115) 的 [Node 18](3a7c17b/18.20.8/sdk.tap) 与 [Node 24](3a7c17b/24.14.0/sdk.tap) 分别通过 167、170 项 SDK 检查。[SQLite 86 项](3a7c17b/24.14.0/storage.tap)与 [PostgreSQL 8 项](https://github.com/xxwtiancai/AgentKernel/actions/runs/52823420084)均通过。两个数据库作业的 0.2.0-g3.10 tgz 逐字节相同，SHA-256 为 `8230748a64f909a2970cab9b89805c93e10009c1494daa20666682a0775ba287`。[收件箱](../../../../api/inbox.md)默认隐藏正文。受权搜索、明示确认、隔离和恢复均按当前成员身份及代次处理。不据此关闭 G3 的全部要求。

<a id="g3-exit"></a>

## G3 同包复验

[49fdab3 的安装验证](https://github.com/xxwtiancai/AgentKernel/actions/runs/52829359138)使用 `0.2.0-g3.14`。包的 SHA-256 为 `2d4f86fece05a6773099de87d2dbf9a05c5ae2f1a598bd6248984e0a87b4bf3b`。Node 18 与 24 的 SDK 分别通过 [178](49fdab3/18.20.8/sdk.tap) 和 [196](49fdab3/24.14.0/sdk.tap) 项。[SQLite](49fdab3/24.14.0/storage.tap) 106 项，[PostgreSQL 17.12](https://github.com/xxwtiancai/AgentKernel/actions/runs/52829078632) 8 项。四组安装与故障作业的 tgz 字节一致。

[前次逐例索引](g3-replay-6db6b0a.tsv)保留当时的缺口。此次同包重放七步交接、16 项跨宿主行为与 R01 至 R12。07 和 R07 的[真实重开](../../../../../tests/store/trajectories.test.mjs#L322)补验取消的前一项不能在子项等待重试时唤醒父任务。14 的[审批与结果](../../../../../tests/sdk/coordination-plan.test.mjs#L383)逐个核对消息号和未答问题。R12 的[独立接收端](../../../../../tests/sdk/v2-subscriptions.test.mjs#L220)跨两次重启仅观察到一次唤醒。

- C04 首发及投递 96 份记录。另对[恢复、取消、核对及重投](https://github.com/xxwtiancai/AgentKernel/actions/runs/52829173543)留下 [300 份记录](c67472c/)，含 252 次中断、36 个对照和 12 个能力不足的拒绝。单库回退仍依赖独立的权威水位。
- [C05 初测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52829269378)与[增加 R10 后重跑](https://github.com/xxwtiancai/AgentKernel/actions/runs/52829760636)各有 100 个种子、10,000 个业务事件、21,432 次决策及 5,428 个接收端效果。保留[逐种子轨迹、输入和三个恢复分支](9b5a0f1/)。重跑不累加样本。
- [六份宿主记录](d332a41/paseo/)均核对了同一份安装包摘要。分别为[旧版调用身份](https://github.com/xxwtiancai/AgentKernel/actions/runs/52830024578)、[权限](https://github.com/xxwtiancai/AgentKernel/actions/runs/52830024433)、[调度控制](https://github.com/xxwtiancai/AgentKernel/actions/runs/52830024561)、[创建恢复](https://github.com/xxwtiancai/AgentKernel/actions/runs/52830024534)、[回执恢复](https://github.com/xxwtiancai/AgentKernel/actions/runs/52830026708)和 [HP15 的 Codex 与 Qwen3 4B Instruct 2507](https://github.com/xxwtiancai/AgentKernel/actions/runs/52830024574)。插件摘要 `87d53d08a8eeeba984bf80adb67e6ef4bf14577d49bc844bf7ab1e3dae470617`。

以上签收限主案第 5 节的已交付动作。多维资源、公平性、完整成本对照和三家接管仍待验。下一步在 G4 分开核对跨池预留、压力与进程归属。G2 同时继续真实客户端测试。

### G2 仓库任务

[初期的审查回复](9169209/paseo/export/)没有真实换行。改用审查者指定的两行与行尾类型后，[真实返工](19cb6d4/paseo/export/)仍有正则双转义。[b849ce1](https://github.com/xxwtiancai/AgentKernel/actions/runs/52829705702) 的[原生组](b849ce1/paseo/export/native/pair.json)在字段函数中引用了外部变量。[接入组](b849ce1/paseo/export/managed/pair.json)以两个 ASCII 常量拼接替换字符串，超出了事先允许的语法。该轮判失败。新增语法须另跑两组，原轮不追认为通过。

[配对实测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52832248671)分开运行 [Paseo 0.22.4](df8171e/paseo/grouping-0.22.4/verdict.json) 与 [0.23.1](df8171e/paseo/grouping-0.23.1/verdict.json)。命令回归四组各过 36 项，审查例均能区分旧代码和新代码。前一版本使用经过核对的本机 owner IPC，两组均拒绝将插件持有的服务权限当成用户身份。后一版本走受保护的用户设备连接。旧版结果不证明两账号交接。

四组仓库任务均到了第四轮，审查仍拒绝修改。先后保留[首次拒绝](4070bdf/paseo/export/)、[复查可见用例](df8171e/paseo/export-0.23.1/)、[双项都拒绝](538e38a/paseo/export-0.23.1/)和[收到字符串布尔值](348bf8b/paseo/export-0.23.1/)。最后一次已经区分两次输出，但不满足当时指定的裁决格式。按失败保留。实际差异文件以 `change.patch.gz` 保持原始空白。每份工作树由各自的真实客户端独立产生。后续作业另验，未用历史答案代替本轮结果。

## G4 首批同包证据

[af9151e](https://github.com/xxwtiancai/AgentKernel/actions/runs/52836490545) 的 `0.2.0-g4.8` SHA-256 为 `9318d93e81c7e9ef5e8c07a48b29c3a006d123df21c07f31ed28f94d02360c15`，与 B1 配对所用 tgz 字节相同。[Node 18](af9151e/18.20.8/sdk.tap)通过 202 项，[Node 24](af9151e/24.14.0/sdk.tap)通过 220 项，[SQLite](af9151e/24.14.0/storage.tap)通过 139 项，零跳过。保留[预算作业第一次失败](53a482e/24.14.0/storage.tap.gz)。IPC 的第二个参数是可选的传输句柄，此前错误地把它计入准备信号。修正后先核实两个进程均看到 0，再核对外部文件只写一次。

- M08.1、M08.2、M08.4 和 M08.5 使用[统一选择](../../../../api/selection.md)与[同库多池预留](../../../../api/allocation.md)。C03 用相反入队顺序争一个账号槽，真实进程暂停超过租期，核对恢复及迟报。两域的 200 次实际选择每两次各得一份。检查跨池交替释放、互不相交的等待者、手动插队、缩容与已提交周期重放。
- M08.3 使用[账户压力](../../../../api/pressure.md)和[用量账](../../../../api/budget.md)。T3 来源比较另测同毫秒的早发迟到。用量未知时保留硬预留。执行侧缺少强制能力的费用不能计作硬限制。
- M09.2、M09.5 的[服务驱动](../../../../api/services.md)分开报告直接子进程退出和完整清理。跨端口的脱离写入者仍在时，不能报告释放。Node 18 不支持限制派生的模式，未获进程树证明时保留未知。

同一批 9 组输入在[路线 A](af9151e/24.14.0/g4-A.json)、[路线 B](af9151e/24.14.0/g4-B.json)和[路线 C](af9151e/24.14.0/g4-C.json)均通过，五次压力状态依次为健康、1、1、1、2。该轮进程内整批耗时分别是 20.85、71.07 和 506.21 ms。C 使用安装包的完整预留、认领、观察和释放，A 和 B 使用抽取规则和简化登记。C 慢于两组。保留[提取范围与差异](../../../../../tests/origin/g4/README.md)，不能外推到宿主接管或端到端性能。

### 小项目 B1

[第一版](3afe495/b1/verdict.json)的适配与清单为 124 行与 28 行。第一次独立核对发现等量错配、撤权、缩容和真实互相订阅没有完整验证。随后[按接收方记录逐项核对](4e34f62/b1/)并补充[第二版合同](../../../../../tests/cost/b1/supplement/README.md)。原生消费程序每次从冻结文件开始，先核实遗漏，再把[补丁](../../../../../tests/cost/b1/supplement/native.patch)应用到临时副本，全部复跑。[首次第二版结果](53a482e/b1/verdict.json)误用旧文件的字节数，已复测并更正。

[第二版实测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52836490534)交替执行六对。每次在新进程内执行两遍，共 24 份外部记录。每遍的文件和数据库独立。热运行仅复用进程和模块。整组耗时包含中断、独立接收和跨进程竞争。见[完整结果](af9151e/b1/verdict.json)及[原始记录](af9151e/b1/traces.tar.gz)。

| 指标 | 补齐能力后的 v1 | G4.8 |
| --- | ---: | ---: |
| 应用生产行与清单 | 162 + 1 | 27 + 1 |
| 安装包字节 | 33,667 | 142,410 |
| 离线安装秒数 | 0.26 | 0.33 |
| 首遍均值 ms | 798.38 | 1,805.15 |
| 第二遍均值 ms | 755.13 | 1,492.86 |
| 记录器进程最高 RSS KiB | 60,436 | 78,360 |

该工作负载的应用侧维护行数减少 135 行，即 82.8%。接入开销更高。[公共运行时](../../../../../packages/runtime/project.js)在此版本共 198 个物理行，随包分发。专用代码计入应用一侧。独立复核最小同能对照和公共实现归属前不签收完整 B1。无付费模型，本轮不能用于推算三家 L2 的维护变化。

### G2 仓库修改、退回与复验

[44554f9 的实测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52836056777)使用真实 Codex 0.180.0、Claude Code 2.1.150 和隔离的 Qwen3 4B Instruct 2507 Q4_K_M。两个版本分别在自己的原生组和接入组中验证。四个工作树各自初始化、写入、建立 Git 索引和生成补丁，模型输入没有其他组的答案。编辑器只允许改写三条声明，随后由独立进程执行。审查者提出两行数据和分隔符，要求返工。复查时给出它自己提出的用例的可见期望值与两份实际输出，要求明确的前后两个布尔裁决。另有九项固定字节检查。首轮漏掉单独 CR 和 LF，四组均真实退回。旧文件、首次提交均未通过审查者用例，最终都通过。四份 `planted` 均为 false。

| 宿主 | 原生与接入耗时秒 | 每组输入及输出 token | 独立复验 |
| --- | --- | --- | --- |
| 0.22.4 | 70.13、70.16 | 2,504 和 160 | [两份结果](44554f9/paseo/export-0.22.4/verdict.json) |
| 0.23.1 | 72.41、72.70 | 2,502 和 160 | [两份结果](44554f9/paseo/export-0.23.1/verdict.json) |

四组各有四次独立计量的模型请求。修改后文件 SHA-256 均为 `8e9f3106d2a2d18e1449d99c266aaaf9d4807b3acee6105c4cfc9a914565b118`，输出摘要均为 `3ca3127373d190c7fcc9c6f2d2e8f3f0595d342afa810fce065ff7d5d5750699`。此轮用 G1R.5 和 G2a.1 插件。转入同一组新版产物重验时必须重新计量，不跨版本计算收益。

### G2 并发交接与恢复

[首次无故障配对](5a903a6/paseo/handoff-control-0.23.1/)后，独立核查发现只终止 daemon 不能证明写入者已死。现由独立进程提交原生组的最后一份结果。接入组使用真实插件进程。宿主的临时观测点只在授权的隔离作业中启用。两个进程的退出证据均先于重开。

[7a33c22 的四个配对作业](https://github.com/xxwtiancai/AgentKernel/actions/runs/52837665612)在主版本 0.23.1 使用 0.2.0-g3.14 安装包及其插件。使用同一指定的 Qwen3 4B Instruct 2507，真实 Codex 提交改动后交给 Claude Code。代理收到第一份模型请求，与审查无关的用户通道消息和 T2 均在第一次模型回复前进入队列。普通消息由自动化设备经真实用户连接发送。T1、用户插话、T2 为同一会话三个独立轮次。T2 先结算，随后 T1 转交另一个获准账号，原持有人被拒绝。每项结果核对原提交、许可、真实调用和收件者。故障组在两项结果均提交后、读取通知前中断。重开后各收一份并核对重复确认。

| 试验 | 原生补齐组秒数 | 接入组秒数 | 证据 |
| --- | ---: | ---: | --- |
| 不注入故障 | 55.58 | 50.43 | [配对判分](7a33c22/paseo/handoff-control-0.23.1/verdict.json) |
| 第一次 | 64.28 | 64.24 | [原生](7a33c22/paseo/handoff-crash-1-0.23.1/native/timeline.jsonl)、[接入](7a33c22/paseo/handoff-crash-1-0.23.1/managed/timeline.jsonl) |
| 第二次 | 49.45 | 46.45 | [配对判分](7a33c22/paseo/handoff-crash-2-0.23.1/verdict.json) |
| 第三次 | 59.68 | 52.99 | [配对判分](7a33c22/paseo/handoff-crash-3-0.23.1/verdict.json) |

总共 8 个隔离样本，32 次真实请求，16 条收件记录。重开只续办已提交结果。该数量不作端到端性能收益或完整 B2 的依据。旧版 owner IPC 没有双账号语义。

### 调度周期恢复和队列压力

[2000189 的安装验收](https://github.com/xxwtiancai/AgentKernel/actions/runs/52838188360)与[PostgreSQL 存储](https://github.com/xxwtiancai/AgentKernel/actions/runs/52838188205)、[小项目复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52838334446)使用的 tgz 逐字节一致。版本 0.2.0-g4.9，摘要 `0170469e2b63fbd5162264d3ba515fd2f11b3e414b9ff5414b43a96579d4dd86`。已通过 [203](2000189/18.20.8/sdk.tap)、[221](2000189/24.14.0/sdk.tap)、[148](2000189/24.14.0/storage.tap) 和 [8](2000189/postgres/postgres.tap) 项检查。原生、安装包适配维护行数分别为 163、28。[B1 同能复测](d051e45/b1/verdict.json)与独立审查确认应用侧通过 25% 门槛，限本工作负载和冻结对照。候选安装包 144,177 字节，首遍均值 1,344 ms，原生首遍 620 ms。

旧周期和新周期交错重开时，四个子进程依次执行 A1、A2、A3、B1。手动插队、新租户、新父任务与 3→1→3 缩放均保留真实接收观察。[队列上限](2000189/24.14.0/queue.json)使用两个同库写入者。第 10,001 项收到 queue_full，已有请求的幂等重放不额外占位。取消和成功预留各释放一个排队位置，进程峰值 RSS 136,112 KiB。这只验证边界与可恢复性，不外推到 C05 全部压力组合。独立审查随后发现等待工作区的写入者可能反过来预约子任务所需的唯一轮次。该问题单独复验。

[嵌入检查](https://github.com/xxwtiancai/AgentKernel/actions/runs/52838413766)另验两个 Node 与 Python 组合。G6b 只推进各家各自预检过的非资源职责。三家切换、停用、回退及在途工作均须逐个实测。

### G2 当期验收

[同包复验](https://github.com/xxwtiancai/AgentKernel/actions/runs/52838050482)与[交接中断](https://github.com/xxwtiancai/AgentKernel/actions/runs/52837665612)均使用 SDK `0.2.0-g3.14` 及插件 `87d53d08…4617`。两次之间只增加了构建记录核对。独立审查确认主案第 5 节 G2 的首条协作路径通过。两版本四组命令回归均为 36/36。仓库任务首版均在真实反例失败，返工后均通过。八个配对作业共 56 次有计量的真实请求。审查轮次由同一会话按序执行。倒序核对针对业务回报的结算。

| 宿主 | 分组原生与接入秒数 | CSV 原生与接入秒数 |
| --- | --- | --- |
| 0.22.4 | [27.01 与 25.04](2675536/paseo/grouping-0.22.4/verdict.json) | [72.45 与 72.51](2675536/paseo/export-0.22.4/verdict.json) |
| 0.23.1 | [50.48 与 50.61](2675536/paseo/grouping-0.23.1/verdict.json) | [55.28 与 54.61](2675536/paseo/export-0.23.1/verdict.json) |

旧版本只验证本地 IPC 配对，双账号交接只验证主版本。客户端使用开源推理后端。官方模型端点未测。此次签收不覆盖完整 B2、三家接管或 G8 最终复验。

### G4 工作区预约补测

[6159128](https://github.com/xxwtiancai/AgentKernel/actions/runs/52838883821) 的[外部子进程记录](6159128/24.14.0/storage.tap)确认等待写入者不会占用释放其工作区所需的执行槽，两个持有者互相等待时报告具体资源。SQLite 150 项通过。独立复核又发现多层让位时缺少祖先占用，单独在后续构建验证。

### G4 当期验收

[7155b0d 的安装验收](https://github.com/xxwtiancai/AgentKernel/actions/runs/52839456909)、[PostgreSQL](https://github.com/xxwtiancai/AgentKernel/actions/runs/52839456937)和 [B1 配对](https://github.com/xxwtiancai/AgentKernel/actions/runs/52839456892)三份包的 SHA-256 均为 `a290b33c6e59a07366053b2c3424d599f79eccac8ce22a1fd846cedbb36cb2a2`。版本 0.2.0-g4.11。Node 18 和 24 分别过 [203](7155b0d/18.20.8/sdk.tap) 和 [221](7155b0d/24.14.0/sdk.tap) 项，[SQLite 152 项](7155b0d/24.14.0/storage.tap)和 [PostgreSQL 8 项](7155b0d/postgres/postgres.tap)通过，零跳过。

工作区占用沿每条已停驻的等待边追到孙任务。重开后，祖先持有工作区，等待写入者无法抢占孙任务所需的最后一个槽。孙任务使用快照时真实启动，争原工作区时给出死锁报告。另一用例核对多个停驻者的相互等待。[队列上限](7155b0d/24.14.0/queue.json)重验通过。独立复核确认 G4 当期要求通过，G5 可以开始。

[B1 六对复验](7155b0d/b1/verdict.json)中，应用维护代码与清单合计 163 行降至 28 行。应用侧减码 82.8%，达到 25% 要求。代价是包体增加到 144,962 字节。冷、热整组均值分别从 360、332 ms 增至 831、794 ms，记录进程最高 RSS 从 60,780 增至 78,584 KiB。费用使用可复核的计量契约。真实收费执行器的强制能力另验。此轮没有进入独立优化。

## G5 工作流与消费方

[首个工作流包](https://github.com/xxwtiancai/AgentKernel/actions/runs/52841055843)的公开接口为 [openFlows](../../../../api/flows.md) 与 [resolveTransition](../../../../api/routing.md)。[真实的 Paseo 工作流库](https://github.com/xxwtiancai/AgentKernel/actions/runs/52841451145)在 45e16b0b 上通过公开的 validateWorkflowIR 加载固定定义，拒绝五种损坏输入。[13 组原版对照](30768df/paseo/reference.json)均与安装实现一致。[A](30768df/paseo/A.json)、[B](30768df/paseo/B.json)、[C](30768df/paseo/C.json) 在正常答复、重复、冲突和恢复后仅推进一次。实际运行时仍须负责动作认领和观察。

第一版的独立复核发现五项问题，包括认领后未收到票据、旧备份重复派发、错误的循环上限处理、失败阶段发布暂存值以及冲突回报被回滚。[第二次复测](607fc27/24.14.0/storage.tap)通过后，继续补测限次回退再入无界路径和触发器恢复时遗漏权威水位。受保护的旧句柄不能继续发出信号。核销未执行的请求必须由宿主独立确认。[真实 Git 工作树](cd07aa2/24.14.0/workspace.tap)检查双作者、相同文件冲突、失效批准、归档与回滚。变更和回滚只在临时仓库进行。

[8d7d245 的消费方](https://github.com/xxwtiancai/AgentKernel/actions/runs/52843924885)安装 `0.2.0-g5.8`，摘要为 `e177df5a4162e02af6109826c77d5f7a625f13a89e801b15575afa1a5545774f`。两版 Node 的 SDK 分别通过 [219](8d7d245/18.20.8/sdk.tap)、[237](8d7d245/24.14.0/sdk.tap) 项。[SQLite 194 项](8d7d245/24.14.0/storage.tap)、[选机 5 项](8d7d245/24.14.0/placement.tap)、[工作树 7 项](8d7d245/24.14.0/workspace.tap)。[触发器](../../../../api/triggers.md)、[看板](../../../../api/board.md)、[上下文授权](../../../../api/context.md)和[配对重连](../../../../api/placement.md)适用范围见各入口。回环两个进程只证明同机传输。工单回写使用独立本地接收者，不计真实 GitHub 服务写入。

### G5 真实客户端

[Gemini CLI 0.74.1](https://github.com/xxwtiancai/AgentKernel/actions/runs/52843859579)初次在尚未声明受信任的目录退出。复测确认目录为空、路径属于本次临时作业后，只在该进程认可它。[客户端记录](ee5c087/clients/gemini-qwen/observation.json)与[独立网关](ee5c087/clients/gemini-qwen/gateway.jsonl)核对到一次 Qwen3 4B Instruct 2507 Q4_K_M 请求，输入 193、输出 2 个 token。没有调用官方模型服务。

[Pi 和 OpenCode 首测](cd07aa2/clients/)分别遇到系统前置消息误拒、额外模型发现请求。后续保留[旧实现重跑](72e5031/clients/)和[适配器调整后的 Pi](ee5c087/clients/pi/observation.json) 与 [OpenCode](ee5c087/clients/opencode/observation.json)。Pi 实际选了 Beta，正确答案是 Gamma。OpenCode 在本地提供方检查阶段退出，零次模型请求。两者都保留失败，下一轮固定加入该错例和新生成输入。

## G6b 真实宿主局部切换

- [Orca 原生 Run 信箱](https://github.com/xxwtiancai/AgentKernel/actions/runs/52839496800)的[补充入口](f96fce5/orca/)证明可替换选批。[认领事务](https://github.com/xxwtiancai/AgentKernel/actions/runs/52842836883)使用 G4.11 验证七种模式。每种各三轮，[双开](3ecd992/orca/both.json)与[只开就绪](3ecd992/orca/claim.json)共用问题和派发输入。独立审查仍需旧执行者已认领后再暂停、换代、恢复的实测。
- [T3 完成收件](f96fce5/t3/local-verdict.json)只覆盖资格。[原始批次规划入口](https://github.com/xxwtiancai/AgentKernel/actions/runs/52842516804)在 G5.2 上[验证](977ef55/t3/cohort-verdict.json)预留、两次合批、抑制和延期。四个未提交事件都进入判断。缺失事件时拒绝。跨进程旧执行者和分配后切换仍需复验。
- [Paseo 通知选择](https://github.com/xxwtiancai/AgentKernel/actions/runs/52839842347)在[五种模式](811140f/paseo/verdict.json)各核对三次。[私有委派入口](https://github.com/xxwtiancai/AgentKernel/actions/runs/52843520072)沿用 G2 的 G3.14 插件，正常、三次中断共观察 [32 次写入](72e5031/adoption/verdict.json)。明确未准入的回执、双职责开关和实际在途旧写者仍须补测。

三个入口都保留原生执行器。当前验收范围限上述分支，各家仍需按 F12、F13、F14 与同一组最终产物核对。未将局部判断的成功换算成 L2 接管、生产代码删除或迁移收益。

## G5 进程、协议与远程交付

- [三节点测试](https://github.com/xxwtiancai/AgentKernel/actions/runs/52846190260)在不同 Linux 启动实例上派发、接收和恢复。三个作业安装同一份 G5.10。使用签名的异步文件传递，测试进程在单独网络命名空间内运行。一份正常样本、三次写入后强制中断共观察到 [4 次执行](98ba505/remote/receiver/starts.jsonl)。[原始回执](98ba505/remote/receiver/receipts.json)与[恢复判定](98ba505/remote/recovered/verdict.json)对照确认输出字节相同。该通道不证明实时 SSH 或生产服务互通。
- [Pi 和 OpenCode 的双样本复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52845739744)保留了数值 376、394、386 的错例和新输入。旧提示下[第一次](9132e33/clients/)只有 Pi 两项都过，[第二次](e90dfec/clients/)只有 OpenCode 两项都过。将同一过滤、排序规则明确为表格查询后，[Pi](c55a219/clients/pi/)与 [OpenCode](c55a219/clients/opencode/)四项均过。每项真实请求一次，重放原任务没有额外推理。不能由此保证模型对任意队列都答对。
- [98ba505 的独立协议对端](https://github.com/xxwtiancai/AgentKernel/actions/runs/52846190216)首次通过 22 项。保留此前 [IPC 准备记录误判](510e943/24.14.0/protocols.tap.gz)与 [22 项通过但类型未通过](c55a219/24.14.0/protocols.tap)两个不同失败。另有便携版许可证遗漏和文档旧路径错误，修正后[完整 CI](https://github.com/xxwtiancai/AgentKernel/actions/runs/52847409800)通过。

[810b835 的同包验收](https://github.com/xxwtiancai/AgentKernel/actions/runs/52848525059)产出 `0.2.0-g5.15`，SHA-256 为 `867a99060f34d47ac3a0126ae11564c686e5a2de98a47abfe78531498d557623`。安装包构建的 [Paseo 插件](810b835/24.14.0/review.sha256)单独核对。Node 18 和 24 的 SDK 为 221 和 239 项，SQLite 196 项，工作区 17 项，协议 50 项，交付流程 6 项，选机 5 项。各组单列。

[协议记录](810b835/24.14.0/protocols.tap)包括真实管道和 Linux 伪终端的执行、取消、超时和退出，ACP 子会话权限撤回、A2A 任务重连、MCP 任务输入、三次进程级回调中断及受管 HTTP 工单服务的续办与过期检查。按每个适配器声明的版本和模式验收。回环测试不等于第三方服务部署。[交付试验](810b835/24.14.0/journey.tap)包括并行改动、独立审查、定点返工、冲突处理、重开和原收件核对。`artifacts.md` 在临时 policy-check 分支使用自动策略。`review.md` 对应独立人工审批，未收到具名决定，当前保持待答。

## G6b 切换补测

[Orca](https://github.com/xxwtiancai/AgentKernel/actions/runs/52845250969)在原生认领后真实暂停，换代后恢复，重新核对迟到成功和失败。[Paseo](https://github.com/xxwtiancai/AgentKernel/actions/runs/52846308362)补测已经拒绝的准入、真正未决的写入、两项职责独立启用和旧进程失效。[T3 Code](https://github.com/xxwtiancai/AgentKernel/actions/runs/52846881251)在消息分配后切换并由 EventSink 拒绝旧票据。影子路径仍需要补齐被分配后丢弃的 ID 计数。三家统一报告归属核对和同包复验仍待完成。

## G6b 指定 L1 职责通过

三家在 510d2f5 上各安装 G5.15，摘要均为 `867a99060f34d47ac3a0126ae11564c686e5a2de98a47abfe78531498d557623`。同一 [assessReport](../../../../../packages/core/reports.js) 先核对操作、实例、代次、尝试和授权，宿主仍对提交和真实执行负责。独立复核通过当期 F12、F13、F14 与在途回执。

- [Orca](https://github.com/xxwtiancai/AgentKernel/actions/runs/52849394793) 的[原生事务和信箱](510d2f5/orca/both.json)可独立切换。两种启用认领的模式各三次换代，均只有后继产生效果。迟到的成功和失败不改变新占位。[Dispatch 分类](510d2f5/orca/reports-managed-verdict.json)记录真实执行数及拒绝的对照组。
- [T3 Code](https://github.com/xxwtiancai/AgentKernel/actions/runs/52849394679) 的[观察](510d2f5/t3/cohort-verdict.json)包含派生事件、水位、分配消息号后暂停的三次真实写者。影子路径多分配一个 ID 又丢弃也被[反例](510d2f5/t3/t3-dual-discard.json)检出。
- [Paseo](https://github.com/xxwtiancai/AgentKernel/actions/runs/52849394786) 核对委派及通知开关、未决确认和撤权，一次正常和三次中断共 [32 次写入](510d2f5/paseo/verdict.json)。[43b83ac 补验](https://github.com/xxwtiancai/AgentKernel/actions/runs/52849614419)拒绝无法辨认的报告绑定，仍为 [32 次](43b83ac/paseo/verdict.json)。[插件摘要](43b83ac/paseo/review.sha256)与 510d2f5 一致。

该范围只验证局部职责。三家所有入口的替换、原生策略退出、迁移净删除和各自 25% 成本门槛都未签收。

## G5 受管 SSH 交付

[01bca29 的安装包](https://github.com/xxwtiancai/AgentKernel/actions/runs/52851050923)为 0.2.0-g5.19，摘要 `7ecacb87df78f2581782403825dcb5a23bec2a897fac6cc7ccbceacfd1ff5ff0`。[Node 18](01bca29/18.20.8/sdk.tap) 和 [24](01bca29/24.14.0/sdk.tap) 分别通过 221 和 239 项，SQLite 196、工作区 17、协议 53、交付 6 项通过。[全仓 CI](https://github.com/xxwtiancai/AgentKernel/actions/runs/52851820509) 和[嵌入](https://github.com/xxwtiancai/AgentKernel/actions/runs/52851820750)通过。

[相对路径](https://github.com/xxwtiancai/AgentKernel/actions/runs/52850528786)和[绝对路径](https://github.com/xxwtiancai/AgentKernel/actions/runs/52851050725)两次试验均在工作进程落盘时遇到权限拒绝。保留 chroot、独立账号和原 Node 授权，改用路径级 O_SYNC 排他创建及追加。[5178f90 同包复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52851876492)通过[判分器](5178f90/ssh/controls.tap)和实际 OpenSSH。正常一次及三次写入后中断，共 [4 次写入](5178f90/ssh/effects.jsonl)。[回执](5178f90/ssh/receipts.jsonl)在新连接按原任务查询，重复投递未再次执行。SSH 只在同一台机器的独立回环网络验证。跨机器异步路径见三节点记录。

## G7 先行验证

- [Go、Rust、Swift](https://github.com/xxwtiancai/AgentKernel/actions/runs/52850528828)均通过已安装的 G5.17 启动 Node 24 桥接进程。Rust 还使用 JS 处理 JSON。[Go](b323d13/go/results.jsonl)、[Rust](b323d13/rust/results.jsonl)与 [Swift](b323d13/swift/results.jsonl) 的两组订单返回 703 和 91，各组数据库摘要、快照及版本相同。审查发现输入范围和乘法溢出不一致，另验上界。
- [原生 Python](https://github.com/xxwtiancai/AgentKernel/actions/runs/52851051010) 在 [3.10](01bca29/python-3.10/python.log) 与 [3.13](01bca29/python-3.13/python.log) 各通过 10 项。两份 0.2.0.dev1 wheel 摘要为 `4229e3b020ede614c2adddfd2026f119f0b2b936e758bf79095b145a970b56f3`，共享轨迹与 G5.19 逐字节一致。依赖失败后的取消、业务数据库异常和小数舍入另验。
- [工作台](https://github.com/xxwtiancai/AgentKernel/actions/runs/52850659699) 有两种宽度和两个真实 Chrome 标签页，另有[双写者竞争](bceb3ea/workbench/service.tap)。[首轮快照](bceb3ea/workbench/browser.json)显示数字转成文本后第十条活动被排在第二条之前。[修正后复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52852026326)中[九条审查事件](f85b6ca/workbench/history.png)顺序正确，之后作业超时，未判整体通过。工作台使用演示身份，不能代替 G5 的授权人。

三条路径版本不同，仅计早期准备，完整 G7、G8 待验。

[97b3ac9 复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52852689976)在截图前激活标签，对单次浏览器请求单列超时。五项服务测试、类型和双标签操作通过。[桌面](97b3ac9/workbench/desktop.png)、[窄屏](97b3ac9/workbench/mobile.png)、[审查记录](97b3ac9/workbench/history.png)及[最终导出](97b3ac9/workbench/completed.png)均复核。[原始快照](97b3ac9/workbench/browser.json)中 17 条记录顺序正确。

G5 最新独立审查还提出接收后认领前崩溃、执行中重连、MCP 未知内容、三种客户端的可分发入口及能力限制等缺口。逐项保留，已有 SSH 证据只覆盖提交后丢回执。

## G7 单项反例及回放

[0ba22ce](https://github.com/xxwtiancai/AgentKernel/actions/runs/52853274718) 为 G5.20，摘要 `240685090a94c8e6393feb844f79262fb6229987193b6a395cbf04ef7838c46b`。P10.U08、P11.E04、P13.E03 的[局部实现](../../../../api/forks.md)用 [SQLite 与真实工作树](0ba22ce/24.14.0/storage.tap)核对会话换号、直接父项、可见关系、发送权限和空闲移动。没有计为源项目验收。

- [Python 回放](https://github.com/xxwtiancai/AgentKernel/actions/runs/52853274790)的 0.2.0.dev2 wheel 摘要为 `ea87cf9604ededd82ad5d3345531f20a19259f17dfe2098334edbe9d046de50c`。[3.10](0ba22ce/python-3.10/python.log)和 [3.13](0ba22ce/python-3.13/python.log)各 14 项。业务回调的 SQLite 失败只影响原任务，结算库写入失败仍暂停调度。父任务依赖失败后保留阻塞，重开后可取消兄弟问题。两个版本与 Node 的[回放输出](0ba22ce/python-3.10/python.json)逐字节一致。
- [真实消费方](https://github.com/xxwtiancai/AgentKernel/actions/runs/52853274814)三端各拒绝 16 组错误金额，目录均无新增文件。合法的五组订单含边界值，[Go](0ba22ce/go/results.jsonl)、[Rust](0ba22ce/rust/results.jsonl)、[Swift](0ba22ce/swift/results.jsonl)复核结果、快照和五组 SQLite 文件字节相同。

## G5 和 G7 交叉验证

[首轮检查点并发试验](https://github.com/xxwtiancai/AgentKernel/actions/runs/52853861371)错误地把 Node 附带的可选 IPC 句柄计入消息。保留[原失败](bdd18e6/24.14.0/storage.tap.gz)，改为分别断言句柄为空和消息内容相同。[b8f5f2c](https://github.com/xxwtiancai/AgentKernel/actions/runs/52854208141) 的 G5.22 在 [SQLite 220 项](b8f5f2c/24.14.0/storage.tap)与[协议 60 项](b8f5f2c/24.14.0/protocols.tap)通过。

- M13.5、P52、P57 的[分支检查点](../../../../api/checkpoints.md)由原流程事务保护。两进程竞争一个答复，先完成的本地分支在进程中断后不重写。挂接后不能从普通流程入口提前完成。该保证限同库同步效果。
- M18.5、F10、F13 的[人工核对](../../../../api/operations.md)保留原动作、首次期限和核对历史。重投未领取、迁移后换代及水位撤回分别验证。独立接收端的证据才能结算未知动作。受保护看板和 HTTP 回执也复用工作流水位。
- M10.5 的直接 MCP 结果和任务终态均拒绝未知内容。保留原任务可补查，未重派。

## G5 已安装客户端

[Pi 及 OpenCode](https://github.com/xxwtiancai/AgentKernel/actions/runs/52854589041)、[Gemini CLI](https://github.com/xxwtiancai/AgentKernel/actions/runs/52854589048)和[独立安装验收](https://github.com/xxwtiancai/AgentKernel/actions/runs/52854837132)均安装 `0.2.0-g5.23`，摘要为 `f0693c4d6fdb868c11c7a30d85969341a98f3c8edc2cee3647ba1c1e5c99de98`。[公共入口](../../../../api/clients.md)不依赖测试用的队列、判分和计量器。[Pi](216e939/clients/pi/) 和 [OpenCode](216e939/clients/opencode/)各两个输入，[Gemini CLI](216e939/clients/gemini-qwen/)一个输入。每个一次实际推理，重复提交无额外调用，第二个许可被拒绝。只验本地 Qwen3 后端的单轮文本，工具和续聊不可用。

[首轮拒绝测试](216e939/24.14.0/protocols.tap.gz)把底层拒绝原因当作最外层字段。[同包复验](5fc2fe8/24.14.0/protocols.tap)检查任务号、失败类型及原始原因，连续三次拒绝后下一函数均能获得唯一执行槽。协议 69 项通过。[存储 220 项](5fc2fe8/24.14.0/storage.tap)、工作区 17、交付 6 项通过。G5 的具名人工决定仍待答。

## G5 预检与重连

[afbbc53 的 13 项预检](https://github.com/xxwtiancai/AgentKernel/actions/runs/52855186395)包含在 [233 项存储检查](afbbc53/24.14.0/storage.tap)内。M13.4 分开记录子命令超时跳过、外层超时派发失败和无法确认停止。即使事件循环先阻塞到过期，实际 spawn 前仍复核期限。适用直接子进程，进程树的独立停止证明未覆盖。

[a3605e3 的 OpenSSH](https://github.com/xxwtiancai/AgentKernel/actions/runs/52855458869)与[三节点异步传输](https://github.com/xxwtiancai/AgentKernel/actions/runs/52855458853)使用同包 G5.25，SHA-256 为 `40e33fa554620aec3f3a53a3c4ac287c713510411d48552eeec328b06b56ec7a`。SSH 一次正常、三次完成后断联，另有三次接收后未认领就中断和三次执行中被新连接观察。核对[原始写入](a3605e3/ssh/effects.jsonl)、[新增交错](a3605e3/ssh/race-effects.jsonl)与[判定](a3605e3/ssh/verdict.json)，十个任务分别写入一次。三节点组独立得到[四个原任务结果](a3605e3/remote/recovered/verdict.json)。未以单机 SSH 证明生产网络。

## U01 原版可见性补查

- [Orca 主版](https://github.com/xxwtiancai/AgentKernel/actions/runs/52855776827)使用原生目录及调用者条件函数，通过[判分器的 12 个反例](b86fa94/orca/controls.json)。[实测](b86fa94/orca/verdict.json)核对 30 条命令、326 个有序命令参数组合、两个隐藏声明、66 个 RPC 和 32 条能力声明。手机路由 11 个，队友与成员的子集分别为 21 和 7。
- [T3 首轮](https://github.com/xxwtiancai/AgentKernel/actions/runs/52855776819)的[完整组](b86fa94/t3/full.json)在父线程只观察到 97 项，缺三个 `t3_widget_*`。临时目录测试显式提供原版功能开关解析结果后，[第二次](https://github.com/xxwtiancai/AgentKernel/actions/runs/52856668711)记录[完整组](9ede878/t3/full.json)中环境和继承值均为 false，显式请求和注册值为 true。[默认组](9ede878/t3/defaults.json)四者均为 false。冻结的 105 名称保持原样，完整组父、子、外部、链接调用方分别有 100、98、72、73 项。默认分别 96、94、68、69 项。另有 [23 个仅展示的名称](9ede878/t3/verdict.json)，不可据此认定可执行。

两家均为固定源码配临时条件，不代表真实设备、账户、配对运行或动态搜索。U01 仍未关闭。U02 和 U03 的原始缺口保留。

## G5 GitHub 只读观察

[首轮](https://github.com/xxwtiancai/AgentKernel/actions/runs/52856368321)在[反例校验](cba88df/github/controls.tap.gz)阶段拒绝带毫秒的 UTC 时间。已增加整秒与毫秒的同值复验、非法日期拒绝、旧认领结算和本地状态分歧检查。[第二轮](https://github.com/xxwtiancai/AgentKernel/actions/runs/52856668679)通过[五项检查](9ede878/github/controls.tap)，用只读 GET 取得本仓两个已关闭的 PR、对应工单及三条评论。[观察记录](9ede878/github/observations.jsonl)核对头提交，重开后去重，零认领、零外发。未保存评论原文。独立普通工单的编辑、关单、乱序等输入为本地契约用例。真实平台外部写入仍无证据。[同包测试](https://github.com/xxwtiancai/AgentKernel/actions/runs/52856668672)为 G5.27，摘要 `d41ce8ad77b73228b0b220aa8c26e2b568651187e7415981439e6a7969472ad1`，[SQLite 253 项](9ede878/24.14.0/storage.tap)通过。

## G5 会话交接和 G7 混合版本

[8aa1bda 的 G5.28](https://github.com/xxwtiancai/AgentKernel/actions/runs/52856961658)覆盖共享 SQLite 权威内的[M12.3、M12.5 会话迁移](../../../../api/handover.md)。[检查](8aa1bda/24.14.0/storage.tap)包含三次激活后回执丢失、三次双进程竞争、撤回后重放同水位旧请求和已暂存的目标会话清理。丢失共同写入权时必须拒绝。此处只验证同机多进程。

[旧包重建首测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52857358507)在安装前因摘要不一致失败。逐一核对 141 个文件，内容全部相同，旧档中 0644 的权限被解包环境改为 0600。临时根目录仍保持私有，仅恢复抽取的原文件权限。未更改 G5.15 的固定摘要。[G5.28](https://github.com/xxwtiancai/AgentKernel/actions/runs/52857688771) 与 [G5.29](https://github.com/xxwtiancai/AgentKernel/actions/runs/52857773207)分别从 G5.15 的独立安装升级、再交还旧版。先验[损坏记录](0079d59/versions/controls.tap)，两次各有[正常一例及三组中断场景](0079d59/versions/roundtrip.tap)，后三组每组在升级及交还各中断一次。原问题、待发动作和去重保留。每例独立进程观察四个动作、一份发票。两组都复核包摘要、数据库、信箱和输出文件。仅覆盖 SQLite 宿主域，未判平台升级。

[0079d59](https://github.com/xxwtiancai/AgentKernel/actions/runs/52857773142) G5.29 摘要 `b7d9743dca15154939d705270c0fe6cd616313d05c4bb3b846bb1065057e2d9c`。通过 [263 项 SQLite](0079d59/24.14.0/storage.tap)和[76 项协议](0079d59/24.14.0/protocols.tap)。工作台新测试[首次](https://github.com/xxwtiancai/AgentKernel/actions/runs/52857773162)在新工作区加载前查询了已撤下的卡片。等待目标工作区与取消状态同时出现后，[同包复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52858061133)通过。[CSV](1044f42/workbench/browser.json)四项完成且版本 34 不变，[JSON Lines](1044f42/workbench/second.json)停在 12，审查取消、导出阻塞。[桌面](1044f42/workbench/desktop.png)、[窄屏](1044f42/workbench/mobile.png)和[切换后的取消](1044f42/workbench/cancelled.png)在 Chrome 检查，未宣称移动真机通过。终端输入占位、通知回执和断连的独立审查另有补测。

## M16 设备命令与 M20 安装

[f95ebd8](https://github.com/xxwtiancai/AgentKernel/actions/runs/52858465941) 的[真实 PTY](f95ebd8/24.14.0/protocols.tap)在启动前拒绝超长帧时释放容量，记录输入的预约、提交、确认三个位置。历史截断和脱离后重连不重复计费。只支持重新附着到仍在运行的监督进程。重启后可读已保存历史。[跨设备提醒](f95ebd8/24.14.0/storage.tap)按连接命名空间区分回执，既有预约在重开后可查。确认到达前切换窗格只结算旧请求，保留未读。未接触个人设备或实际推送平台。

[b556210 的 SDK](https://github.com/xxwtiancai/AgentKernel/actions/runs/52859131901)、[两版 Python](https://github.com/xxwtiancai/AgentKernel/actions/runs/52859107773)及[Node 独立消费方](https://github.com/xxwtiancai/AgentKernel/actions/runs/52859107750)按[摘要表](b556210/sdk/SHA256SUMS)核对。Node 包 0.2.0-g5.31 `77d25053fe851cff709fd3e232ec42c1368e588ff2bdda6b49c3083ec420840e`，Python 包 0.2.0.dev3 `768abbe21d1b6f75aee500ed8df5cbd9e0343081a8c60ac9ddd008d40cdf16bc`。两份 wheel 与嵌入测试构建逐字节一致。两种 Python 各 14 项过，轨迹与独立 Node 输出一致。Node 18 和 24 的 SDK 222、240 项，[SQLite 267 项](b556210/24.14.0/storage.tap)、[协议 81 项](b556210/24.14.0/protocols.tap)、工作区 17、流程 6 项通过。实际 [Pi 与 OpenCode](https://github.com/xxwtiancai/AgentKernel/actions/runs/52859107732)单轮样本复验通过。

## M10.3 与 M13.1 交接中的错误裁决

[第一组](https://github.com/xxwtiancai/AgentKernel/actions/runs/52859107912)的[模型原始回报](b556210/duo/trace.jsonl)中，环境从占用 1 个槽变为占用 2 个，复核者算出剩余 6 个，却同意了原配置 7 个。[第二组](https://github.com/xxwtiancai/AgentKernel/actions/runs/52859228349)的[原始回报](afcdbdc/duo/trace.jsonl)同样计算出上限 6，仍接受 9 个。两例均在测试内失败，未部署任何策略。后续由宿主在提交决定前独立检查容量，模型无权放宽硬约束。原始失败输入和新输入一并重验。

[997a3a4 交接复验](https://github.com/xxwtiancai/AgentKernel/actions/runs/52859739931)沿用 G5.31，先验[裁决判分器和业务约束](997a3a4/duo/controls.tap)。每个样本用真实 Pi 起草，OpenCode 根据更新后的计数退回，Pi 读取退回记录后修正，OpenCode 再次审查。每步重开 SQLite 工作流，复核客户端启动、请求和退出。分别将[七个改为六个](997a3a4/duo/prior/trace.jsonl)、[九个改为六个](997a3a4/duo/prior2/trace.jsonl)、[新输入七个改为四个](997a3a4/duo/fresh/trace.jsonl)。合计 12 次本地 Qwen3 推理，输入 3,185、输出 219 token。总耗时 77.16 秒，峰值 RSS 7,758,472 KiB。没有把配额写到外部系统，模型裁决不满足具名审批。[同包全仓 CI](https://github.com/xxwtiancai/AgentKernel/actions/runs/52859143592)已通过。后续发现以下过期缺陷，禁止以该版本签收工作区授权。

## G5 过期批准

[G5.31 反例](https://github.com/xxwtiancai/AgentKernel/actions/runs/52860238399)的[原始结果](37e21f3/24.14.0/workspace.tap.gz)中，另一个进程持有数据库写锁，原先有效的授权在等待期间过期。发布和回滚均未拒绝。G5.32 在取锁后和发出 Git 引用更新前复查。[1d7508f](https://github.com/xxwtiancai/AgentKernel/actions/runs/52860558675)的[工作区 20 项](1d7508f/24.14.0/workspace.tap)全部通过。两条路径的目标引用和回执引用都保持不变。新增只读查询能在批准过期后按原凭据核对历史发布结果。包摘要 `7d6847c0a2d9c4088f2e96defcbfda4381736b703660e38dfc4643962a7a1839`。

## B6 局部原始对照

- [P48 原版](https://github.com/xxwtiancai/AgentKernel/actions/runs/52860558834)使用 Agentbox dcb4fef3 的 FairScheduler。六个独立进程各七组冷、热输入通过[固定判分](1d7508f/p48/verdict.json)。在此共同范围 A1 沿用 A0。新增生产维护量为零，减码率不可计算。每租户执行上限和全局等候上限分开，原入口未提供单租户独立等候上限。
- P59 仅限公开行为，A0 未取得。独立 A1 初次遇到[文件同步 API 被拒](https://github.com/xxwtiancai/AgentKernel/actions/runs/52860558790)，保留原权限，改为按路径同步落盘。[复验](https://github.com/xxwtiancai/AgentKernel/actions/runs/52860827923)五次正常及三次提交后中断[均通过](fb12029/p59/verdict.json)。每次三份追加、三次读取和四份隔离，邮件操作按原 ID 恢复。[A1 维护代码](fb12029/p59/cost.tsv)为 50 行。未据此推断上游实现表现。

## G5 多仓冲突和独立交还

[同包重复检查](https://github.com/xxwtiancai/AgentKernel/actions/runs/52860827936)中，持锁的辅助进程在 COMMIT 遇到另一读锁，[退出码为 1](fb12029/24.14.0/workspace.tap.gz)。过期操作已被拒绝，整项按失败记录。辅助进程增加有界忙等待，不更改准入期限。另有[第一轮多仓发布](https://github.com/xxwtiancai/AgentKernel/actions/runs/52861164095)的[28 项](5d4b82a/24.14.0/workspace.tap)及[回滚只读核对](https://github.com/xxwtiancai/AgentKernel/actions/runs/52861441635)的[同路径记录](433e3a2/24.14.0/workspace.tap)。

[5dd6c27 的 31 项](5dd6c27/24.14.0/workspace.tap)在[安装包](https://github.com/xxwtiancai/AgentKernel/actions/runs/52861789536)上通过。P12.E01 记录两个成功仓、一个冲突和一个明确跳过的仓，修复后只补办冲突仓。三次 Git 已提交但批次未落盘的中断均恢复。遇到已经不可访问的首仓时，继续策略仍能核查后仓，停止策略保留未决，撤权时整批拒绝。P12.E02 仅核对工作树实例、停止证据和未保存修改。未验证原生窗格与钩子。各仓分别提交，不能提供跨仓原子性。

## G7 同负载成本对照

**P48 回调队列。** [G5.35](https://github.com/xxwtiancai/AgentKernel/actions/runs/52861789640)、[G5.36](https://github.com/xxwtiancai/AgentKernel/actions/runs/52862074886)、[G5.38](https://github.com/xxwtiancai/AgentKernel/actions/runs/52862482197)均复用同一份原版输入、记录器和判分器，各六对交替顺序，逐例核验回调、上限、超时和错误。G5.36 补上饱和会话之后的轮转、授权前取消和过期水位。G5.38 补上缩容失败后的唤醒。[末组](1e7ddb8/p48/verdict.json)原生新增生产量为零。接入方 22 行，含绑定 16 行和配置 6 行。[完整成本](1e7ddb8/p48/cost.tsv)另列调度器实现。原生与接入七例合计冷耗时中位数 154.74 和 154.67 ms，热耗时 151.71 和 152.42 ms，均包含刻意等待的 150 ms。原生加载 TypeScript，包加载 JavaScript。没有减码或性能领先结论。

**P59 独立文件信箱。** [首轮配对](https://github.com/xxwtiancai/AgentKernel/actions/runs/52862238028)在 G5.37 上完成六对，每侧每对五次正常、三次提交后中断。[结果](23cfcc9/p59/verdict.json)与[原始观察](23cfcc9/p59/observations.tar.gz)包含收件文件、读取、回信和损坏件隔离的核对。按[维护成本](23cfcc9/p59/cost.tsv)，A1 为 50 行，B 宿主侧 7 行加专用实现、类型与导出 160 行，共 167 行，增加 117 行。每八例进程耗时中位数 1.595 至 1.875 秒。保留负结果。A0 仍不可用。

## G5 单项观察索引

[g5.tsv](g5.tsv)保留 M10.1 至 M15.5 的 30 个子项与部分多证据行。状态限定在指定路径，不能据此计算 G8 完成率。G5.38 的[安装包检查](https://github.com/xxwtiancai/AgentKernel/actions/runs/52862482279)使用摘要 `9e094860fb2953c8271399ea98b78b1cd1a9ca76e9f0732da4bf497103d79bf8`，通过 Node 18 和 24 的 SDK 233、251 项，SQLite 267、工作区 38、协议 81 和交付 6 项。归档只证明各自已列出的观察，需在同一最终构建复验。

最早的阶段前置仍为 [G5 临时仓库审批](../../../../../tests/journey/README.md)。接收授权人明确决定前，禁止使用目标分支 delivery 的人工批准。策略分支和演示身份均无权代答。完成对应的真实操作回执及阶段复核后才能启动 G6c。此前可继续查验原版目录和无前置冲突的 G7 能力。
