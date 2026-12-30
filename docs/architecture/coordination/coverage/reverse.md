# U03 · 入口反查与未决差集

[核查结论](README.md) · [主版本与旧筛查](sources.md) · [原始项目清单](../../../roadmap/agentkernel-v2-projects.md) · [原版调查](inspection.md)

**结论。** 上轮用关键词发现候选文件，漏掉了直接控制授权与停止的真实入口。本轮按注册源反查，并对旧候选全量校验文件身份。P04 至 P63 各自至少补入一组验收。已有明确断言的项目可逐项回查。要证明所有公开入口的语义都已归类，仍缺跨语言、动态注册和条件分支的完整对应关系。

## 双向核查

1. 固定项目、仓库、提交和入口类型。先从公开命令树、工具注册、SDK 导出、路由声明、事件、权限与存储定义出发，再追踪实际处理器和上游测试。一个命令可以按参数触发多条路径，一个模块可定义多种请求。按用户、设备、部署、开关、调用来源和目标实例拆分结果。
2. 检查每个入口的来源、实际副作用、权限、超时、重试与恢复。判断一致才合并语义，原入口和反例仍保留。每个 Pxx.Uyy 条目直接指向原生依据、模块、负责阶段和必须成立的结果。角色与前提按所在表的约束继承。原来的 S、C、R、X、E 和三家要求继续生效。
3. 从旧候选反查。测试、手册、代码示例和随仓参考代码只代表来源类型。保留里面描述的约束，不能把文件整体从需求中删除。只有逐项确认不影响协作的行为才可排除，记录原因与出处。对同一入口指定的不同角色分别取证。
4. 从最终要求回查。每条新行为须可定位到主版入口或有明确版本的公开材料。每个清单在原生目录中有、映射表中没有的项都要进入复核。映射表有、原生目录中没有的项单列兼容、条件注册、目标增强或错误映射。不得用一个方向没有遗漏替代另一个方向。

| 责任组 | 分母与证据入口 | 新增独立断言 | 重点反例 |
|---|---|---:|---|
| P01 至 P03 | [原生目录及逐名索引](inspection.md) | 沿用 51 个 H 与 32 个平台变体，追加同号子断言 | 服务账号与调用者、延迟搜索、设备路由、失效按键、粘贴和提交 |
| P07、P19 | [远端与移动](remote.md) | 36 | SSH 不等于云、通知不授予执行权、不同部署的逐设备撤权 |
| P10、P23 | [组织部署和托管](hosted.md) | 48 | 分池、额度、异步停止、同名操作不同路径、真实授权组合 |
| P13、P43 | [KanDev、OpenClaw](gateways.md) | 16 | 同名停止的作用范围、允许读但有副作用、未公告的核心方法 |
| 其余工作台与终端 | [15 仓](routes-workbenches.md) | 30 | 仅菜单或提示、过期回收、脱离的后台进程、不可安全重试的撤销 |
| 编辑器与委派工具 | [16 仓](routes-engines.md) | 33 | 新开用户线程、工具版本、实际入队的刷新接口 |
| 工作流和执行框架 | [18 仓](routes-frameworks.md) | 31 | 会写回状态的查询、实际批准范围、立即停止与轮末排空 |
| P28、P29、P35、P49、P59 | [公开产品和发行目录](routes-public.md) | 30 | 零值含义、离线建单、预约重放、建议依赖和强制依赖 |

P04 至 P63 共 224 条新断言。组之间不重复计算项目。Pxx.Uyy 与总账里的 U01、U02、U03 是不同层级，前者表示单项行为，后者表示退出条件。各表内同组列出的名称逐名适用，禁止只选一个代表就关闭全组。

## 用此前漏掉的分支检验方法

| 复核对象 | 旧筛查的问题 | 新的独立判据 |
|---|---|---|
| P01 | [视频制作指南](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/.agents/skills/launch-video/SKILL.md#L1-L30)的 Workflow 指制作过程。旧清单另含 551 条 `.repos/` 路径 | 前者不产生用户任务。依赖参考仓按宿主真实引用回查，不能一律当作 T3 的内置接口或一律删除 |
| P02 | 原表漏掉 [Dock 按键](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/renderer/src/components/native-chat/tools/tasks/dock/WorkerDockRowAction.tsx#L60-L78)及[当前行复查](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/renderer/src/components/native-chat/tools/tasks/dock/worker-dock-stop-check.ts#L35-L76) | O.X08 在按下到生效之间断线又恢复，旧按压不能生效。HO02 将粘贴与真正提交分开 |
| P03 | [插件工具注册](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/tools/plugin-tools.ts#L9-L52)不符合旧的单数注册名匹配 | HP14 至 HP16 按域、调用者、开关、权限及提供方多条件复核，禁止只按工具名授权 |
| P07 | [CLI 总入口](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/CLI/cmux.swift#L7188-L7204)超过原文件长度限制 | P07.U06 至 U08 复核本地消息和 VM 别名。`inbox` 带 [mark-read](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/CLI/CMUXCLI%2BAgentMessages.swift#L188-L208) 会另发写操作，禁止据命令名当作纯预览 |
| P23 | 旧候选命中 75 个变更模块中的 3 个，无查询和订阅模块。一个创建模块展开两种输出 | 以 [119 个模块和 123 个操作或根字段](warp-graphql.tsv)逐行核对，实际可见权限和后端行为按 P23.U01 至 U24 分测 |

[P48.U02 至 U05](routes-frameworks.md)是另一组负对照。只读单节点 HTTP 注册会遗漏[根入口重导出](https://github.com/rlaope/agentbox/blob/dcb4fef325768262b8dce60ebab966f2d3714c7a/src/index.ts#L1-L31)的网关与快照。仅将名称映射一次也会漏掉强制替换的崩溃间隙。核查须从包清单走到导出、实际处理器及错误路径。

## 已单独对账的集合

| 原生定义 | 对账单位与结果 | 不能外推的部分 |
|---|---|---|
| P10 [完整 Swagger](coder-api.md) | [519 项方法与路径](coder-api.tsv)逐项对 Go 注解和处理器，保留原专题 178 个操作 | 声明外的特殊路由另记，不能由方法推断纯读 |
| P07、P30、P37、P50、P57 [另外九份接口说明](api-surfaces.md) | [771 个来源操作](api-surfaces.tsv)。每份规格独立按方法和路径对账，再比较同名操作在不同版本、部署和权限下的差异 | 同一文件有多份副本，不能把行数当独立需求数。引用不完整的规格先看定义端 |
| P23 [公开服务目录](hosted.md)和客户端 GraphQL | 公开目录 110 个操作，客户端 123 条操作名或根字段。两套目录分开核验 | 不按相似动词强行认定等价，不能自动执行未见的端点 |
| P13、P31 [三份 YAML](api-surfaces.md) | [977 条来源操作](yaml-operations.tsv)与各自同版客户端绑定对账。两族云端代理另记缺口 | 客户端由同一合同生成，缺失项可能两边都没有。不能从集合一致推断服务端已穷尽 |
| [包入口与条件导出](exports.md) | 分开保存声明、条件、模式键、用户入口和实际实现。存在重导出时继续检查目标文件 | 不能用清单中出现的名字证明实际能调用、无需授权或支持恢复 |

以上四组 HTTP 目录合计 2,377 行来源记录（519 + 771 + 110 + 977），包含重复版本，不能与原 288 条专题记录再次相加。按来源独立对账，验收仍按可观察行为和角色逐项计分。

## 必验的具名分支

下列分支挂入现有 ID，不增加独立计分项。判分器须能逐条识别动作身份、派发范围和实际回执，不能只根据操作名称推断。

| 绑定 | 源码里的差异 | 必测行为 |
|---|---|---|
| P06.U02、M06.2 | [旧的自动批准路由](https://github.com/openchamber/openchamber/blob/77238646834926a445f21f1bb31efbb440215194/packages/web/server/lib/notifications/routes.ts#L432-L433)仍注册，响应为 410 | 报退役并走获权现行路径。不得当作批准、临时错误重试或对整台设备放开权限 |
| P09、M10.1 | [Xum 命令](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/src/cli/index.ts#L178-L206)存在面向帮助的占位定义，打包方式影响 run、workflow 等可用性 | 分开核实帮助、真正分派和可用执行环境。无可用运行路径就显式拒绝，不能通过未获权的后备通道执行 |
| P40、M17.4 | [编辑器 URL](https://github.com/OpenHands/software-agent-sdk/blob/de083aaac0ffa744f25bca5ff09adcd10b892a57/openhands-agent-server/openhands/agent_server/vscode_router.py#L23-L54)可携带认证信息 | 查可用性只用授权状态证据，不收集、不记录也不转交包含凭据的链接。关闭、未运行和已就绪须区分 |
| P42、M19.5 | [树控制预览](https://github.com/paperclipai/paperclip/blob/0b393392039e19339cae75227195723fbe0b9bf5/server/src/routes/issue-tree-control.ts#L130-L155)记录活动，[工具搜索](https://github.com/paperclipai/paperclip/blob/0b393392039e19339cae75227195723fbe0b9bf5/server/src/services/tool-gateway.ts#L16101-L16149)也能写入调用事件和审计 | 只读对照只复用原请求的已授权结果。核实审计写入次数不增，不得从预览权推导停止权 |
| P45、M09.4 | [提交取消](https://github.com/agentscope-ai/agentscope/blob/818e574b50e29e6336da88c00e70a3e049cb0e19/src/agentscope/app/_router/_chat.py#L132-L189)可区分未开始、已开始和无法核实 | 内存回执丢失先查持久绑定。已开始时按原 reply_id 定向中断。缺绑定时保持未知，不直接释放资源 |
| P60、M05.4 | [死信重投](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/f9a1e580ad6085ad5171edb34e7748930c2be923/src/cli/commands/channel.ts#L58-L75)可能再次向窗格键入已收文本 | 清单读取不消费。原输入是否生效未知时不能默认为安全重投，保留源消息、尝试和操作者 |
| P63、M19.5 | [历史 GET 入口](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-studio/autogenstudio/web/serve.py#L12-L27)可实际运行团队 | 观察器不得调用。业务调用另验启动授权、异常状态和真实执行次数，不凭 HTTP 状态码报成功 |
| P10、M03.1 | [启动单元](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/cli/sync_complete.go#L12-L39)，complete 标识启动单元结束，允许依赖它的其他单元继续 | 同名任务仍须独立结果，单元完成不得成为任务成功或审查批准 |
| P13.U02、M09.4 | [树控制](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/office/tree_controls/handler.go#L20-L78)，暂停、取消、继续和还原取得 hold，后两项可能冲突 | 核对 hold 版本与实际运行。409 重读，200 也不能直接释放进程，保留独立手工暂停 |
| P30、M14.1 | [批次检查](https://github.com/gastownhall/gascity/blob/828eafece0cfbd19083226b94a37a8be68182d8b/cmd/gc/cmd_convoy.go#L2015-L2036)，检查可能主动结批并记事件。部分存储不可用时其他批次仍可能改变 | 观察不重发检查。失败后逐批核对，禁止按整个请求失败重做已完成组 |
| P30、M05.4 | [延迟提醒](https://github.com/gastownhall/gascity/blob/828eafece0cfbd19083226b94a37a8be68182d8b/cmd/gc/cmd_nudge.go#L382-L409)，drain 会尝试真实投递 | 核对首次送达和丢确认，预览不可调用 drain |
| P31、M09.5 | [会话回收](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/backend/internal/cli/session.go#L512-L546)，批量清理与永久删除是不同动作 | 只授权清理已终止会话时不得永久删除。工作区和产物保留单独取证 |
| P32、M09.4 | [Stop 钩子](https://github.com/gastownhall/gastown/blob/c781c1204077a55db0f0a5413293d518ca69ee43/internal/cmd/signal_stop.go#L17-L47)，轮次边界钩子可检查排队工作 | 按原生状态决定能否继续，不能把收到了钩子当作终止凭证 |
| P60、M08.3 | [运行费用](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/f9a1e580ad6085ad5171edb34e7748930c2be923/src/cli/commands/budget.ts#L182-L192)，金额 0 在该命令里意味着移除本次运行费用限制 | 宿主规则与内核硬限分别验证，不能把这个约定传播到其他字段、租户或资源 |
| P37、M05.5、M09.4、M16.2 | [队列删除](https://github.com/anomalyco/opencode/blob/48847441809689c7e1362a3ac657a4d7a0034fa7/packages/tui/src/routes/session/index.tsx#L981-L992)、[脚本取消](https://github.com/anomalyco/opencode/blob/48847441809689c7e1362a3ac657a4d7a0034fa7/packages/tui/src/routes/session/composer/jobs-tab.tsx#L113-L121)与 [Shell 终止](https://github.com/anomalyco/opencode/blob/48847441809689c7e1362a3ac657a4d7a0034fa7/packages/tui/src/routes/session/composer/shell-tab.tsx#L96-L109)可共享 [Ctrl+D](https://github.com/anomalyco/opencode/blob/48847441809689c7e1362a3ac657a4d7a0034fa7/packages/tui/src/config/keybind.ts#L137-L263) | 先核焦点、选择和目标实例。切换标签或迟到事件不能误删提示或杀错进程。优先表 11080、11081 是展示快捷键的取值，保留误报结论，处理器在这里另验 |
| P42、M07.3、M19.4 | [服务重启](https://github.com/paperclipai/paperclip/blob/0b393392039e19339cae75227195723fbe0b9bf5/cli/src/commands/service.ts#L223-L226)会[登记重启意图](https://github.com/paperclipai/paperclip/blob/0b393392039e19339cae75227195723fbe0b9bf5/cli/src/commands/service.ts#L129-L154)。优先表 11732 由旁证改判入口 | 分测保留运行、等待排空和版本不符，核对请求时间、执行归属、旧回执隔离和禁止重复启动 |

### P07 的跨语言协议

[命令与事件表](cmux-sdk.tsv)按[固定协议](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/cmux-tui/spec/sdk-schema.json#L1-L35)的名称、权限、最低版本和附加能力绑定。对 [Java](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/cmux-tui/bindings/java/src/com/cmux/raw/Commands.java#L132-L256)、[Go](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/cmux-tui/bindings/go/raw/generated_metadata.go)、[Python](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/cmux-tui/bindings/python/cmux/raw/_generated/metadata.py)、[Rust](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/cmux-tui/bindings/rust/src/generated/metadata.rs)、[TypeScript](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/cmux-tui/bindings/typescript/src/raw/generated/metadata.ts)、[C++](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/cmux-tui/bindings/cpp/src/raw/generated/protocol.cpp)做静态集合比较，119 项命令的这四列分别一致。未运行绑定，不能据此宣称其他字段或行为等价。

- M16.2、M17.5 分开验证基础控制 83 项、前端 26 项、本地管理 7 项和提供方授权 3 项。后三类各自继承基础控制，不互相继承。逐命令核对最低版本、能力、传输、字段附加限制和真实授权。Java 的 `values.put` 在此处用于注册命令，不能作为普通字典误报丢弃。
- M16.5 依据协议的 50 种事件分别检查订阅、附着、重连与溢出。`client-list-invalidated` [只可序列化、不会发出](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/cmux-tui/spec/sdk-schema.json#L12044-L12057)，不能依赖它唤醒或解除等待。
- M20.5 保留线上 uint64 与包内不透明 ID 的区别。边界须在浮点转换前无损解析，按规范十进制往返。测试最大 uint64、连续两个超过 JS 安全范围的编号、版本号、帧序和预留号。若上游已经截断，则拒绝对该对象执行控制。


## 本轮数据怎么复核

[逐仓统计](registry-audit.tsv)与上一轮固定版本相连。对 58 个可读取主仓重新取得相同提交的归档，在读取每个旧候选时按 Git blob 计算文件身份。对照原始文件跨度、内容与新入口关联。原来 57,714 个候选全部匹配，缺文件和内容不符均为 0。五个只用公开材料的项目单列，不读取受限实现。

旧候选按文件角色依次拆为参考资料或工具链、文档、测试、样例、其他源码。归类只说明该线索出现在哪里。按此顺序共 2,709、8,086、22,297、993、23,629 份。引用相同的文件不能证明该文件内全部分支都已验收。为避免误判，目录清单与独立判据由上方各证据页管理。

第二条路线读取固定归档内 2 MiB 以内的常规源码、文档、脚本、配置和协议文件，共 598,191 份。与首次文件筛查的后缀及忽略目录不同，不能用两轮计数之差当作新增能力。另列 61 个超限路径，补查 CLI、工具、生成客户端和测试等 25 份材料。其余为录制输入、资源、语言包、快照及随仓参考资料。这条路线不解析所有生成逻辑。

本地保留 `.local/checks/agentkernel-g0-02/files.tsv.gz` 与 `declarations.tsv.gz`。前者按原项目与路径逐条记录身份、原定位、材料类别和复核提示，后者记录具名线索、行号和可能相关的验收模块。`openapi` 的 1 表示整个文档，由 HTTP 方法与路径定位。模块提示由动作词和文件名推导，不是判定。两份索引都不能充当准入证据或产品工作量。正式证据直接引用上游文件及版本，不依赖本地大文件。

**发现路线的差集。** 依据命令注册、工具注册、路由、公开包导出、二进制、OpenAPI 和 GraphQL 的文本形态，得到 19,833 条优先核查线索。其所在文件有 419 份在旧表内，另有 3,137 份在旧表外。存在非公开辅助方法、同一调用的多处声明和参数组合，不能把这些数当成入口总数。尚不能逐一证明每个语言绑定、非默认配置、设备分支、宏生成和外部注册的身份与处理结果。全局未分类入口数未知，不能写成零。已核验的注册族按各表保留。新增反例或证据时在原编号下追加分支或新增 U 编号，不得移除原条件。

## 优先线索逐行复核

[分仓结果](priority-summary.tsv) · [原始位置、判定依据和复核条件](../evidence/priority.tsv.gz) · [包路径的条件展开](../evidence/packages.tsv.gz)

19,833 条记录使用独立序号。文件位置用项目主提交、原路径、1 基行号标识，OpenAPI 采用文档首行加方法与路径。原标识是抽取时的文字，包括会被判为误报的名称。版本来自[逐仓索引](registry-audit.tsv)，不把相同文件内其他编号当作该入口已经通过的依据。

按原位置对接规范、包清单、原生注册表和已查证据。首轮直接对应或复核 5,727 条，其中 83 条仅因引用范围重合而入选，另行回读原始语境。其余 14,106 条按来源分六组，结合原行、附近处理器、命令分派与上下文作静态归类，采用相同规则批量分析同一注册族，复核高风险分支。没有逐一实际调用，也没有用规则推断具体用户已经获权。

| 静态性质 | 记录数 | 含义与复查方式 |
|---|---:|---|
| 入口 | 9,327 | 已定位到命令、处理器、接口或有公开调用者的入口。按行内模块或用例复核目标、授权、效果与恢复。包括条件拒绝、退役和别名，不能当作相互独立且可用的功能 |
| 接口声明 | 1,287 | 原始文本筛查与具体规范记录对应的子集。规范本身逐条对账，不能仅以这些行代替上面的 2,377 条来源记录 |
| 包声明 | 4,140 | 能按包、请求名和键类型定位。完整条件树仍以[包目录](exports.md)为准，私有、参考、禁用、模式和重导出分别处理 |
| 旁证 | 2,703 | 客户端调用、编译副本、挂载、兼容别名、测试或内部辅助。保留独有断言，不重复声称独立服务端入口 |
| 误报 | 2,376 | 非注册的字段取值、夹具、展示或样例等。只排除本次被误认为注册的表达式，不排除整份文件或原有要求 |

本批每行有性质，**仍不能把全局未分类入口数写成零**。优先表只含 56 个有上述模式命中的主仓。P22、P41 即使没有优先模式命中，仍有明确的原生入口及[终端](routes-workbenches.md)和[HTTP](routes-engines.md)反例。另五个项目只查公开资料。其余 SDK、UI、存储、配置和事件线索未因该表完成而自动关闭。分仓结果末四列保留复查前后的增量，详见下表。

压缩表为 UTF-8 的制表符分隔文本，首行字段名。按上游原件定位时，须还原用于防止电子表格解释的前导单引号。不存在逐端点运行证据。合并别名或从旁证提升为独立义务时保留表中原键、上游提交和条件差异。

## 其余六类线索与反向漏项

[分仓文本形态](secondary-sources.tsv)按同一提交回读其余 579,430 处文本，全部能在原行定位。与优先表 19,833 行合并，等于[逐仓索引](registry-audit.tsv)的 599,263 条具名线索。其余六类分别为函数、值、类型或模块等 SDK 线索 483,614 处，界面绑定 8,094 处，操作与字面量 25,140 处，存储标识 4,441 处，选项或环境项 29,029 处，事件 29,112 处。按发现模式分开，文本形态不证明对外可用。“协议操作”是文本模式，也会误收名字为 query 的局部变量。分仓计数只取最终明细，逐仓满足具名线索等于优先线索加其余六类线索。只读公开资料的项目保留 NA，不写成零。两类事件按行内发出或接收形式先分流，实际方向以处理器为准。

逐处定位见本地 `.local/checks/agentkernel-g0-02/secondary.tsv.gz`。线索行对应 declarations 表去掉表头后的序号。“原位”表示原标识能在原行找回。“引用”只指本批取证时 Markdown 固定提交行号范围有交集，不能证明已验收。记录数不作需求数，未逐项确定全部实现分支。复核先查可执行导出、签发权限、消息重投和销毁入口，再查类型、事件、存储与配置带来的不同结果。跨文件合并要给出共同处理器与权限依据。

**双向漏项已证实。** 从非优先线索查到 Y1 至 Y3，按三份原始规范的路径和方法逐项比对后补回 243 个仅靠文本模式漏掉的操作。继续从桌面客户端反查又发现 [P31 的两族代理](api-surfaces.md)不在同版 Cloud 声明及生成类型内。两族按 M12、M16、M17 和产物权限分别保留，实际覆盖范围待官方目录证明。即使把每条文本都按名字归类，也不能由此证明入口完整。

## 新增责任复查

[项目与模块的 183 处候选差异](responsibilities.tsv)以优先行号、冻结源码和条件判据为键。在增补前的主映射之外，计入 178 组新责任，保留 5 组旁证、0 组待核。主表和模块反向索引只增加经确认的责任。单个受检入口可以证明某模块必须承担责任，不能由此证明同组其他命令全部等价。复核后的变体沿用对应模块的交付方式和阶段，按原始入口分别保留正反例。非独立登记和误报不删除其背后的真实功能。

对仅作旁证的五组关系另查实际责任，原行号不变。P11 的 5856 至 5861 归 M18.2 事件追踪，P17 的 7516 归 M10.1 版本输入，P32 的 10490、10492 归 M17.2 路径授权，P33 的 10494 归 M16.1 工作台。P54 的 17359 归 M17.1 组织可见性，17360 至 17364 归 M17.4 配置和凭据保护。`responsibilities.tsv` 中的模块表示曾经提出的归属，`priority.tsv.gz` 记录复核后的实际归属。包声明的模块只表示需要查哪条分发规则，不能单凭它增加项目的功能责任。

例外检查包括生命周期命令被当作运维旁证、HTTP 方法被当作安全证明、界面快捷键的展示位置被当作真实处理器，以及源文件和发行文件重复计数。G0 只登记可从原件证明的条件，实际执行权与效果必须从对应原生环境另取证。
