# G0a · 冻结版本与试验条件

[阶段结论](../coverage/README.md) · [同能成本与判分输入](comparisons.md) · [验收规范](../../../roadmap/test-spec-agentkernel-v2.md)

取证日为 2026-12-30。只核对了源文件、包元数据和已有回执。本页固定以后应当使用的输入与限制，当前证据等级 E0。实际安装、服务可达、兼容、性能、授权与费用都不从元数据推断。其他文件里的原始调研提交只解释发现经过。

## 版本与交付对象

| 对照 | 冻结主样本 | 兼容、升级样本及选择理由 | 运行约束 |
|---|---|---|---|
| B0、B1 | [本仓 e9a985b](https://github.com/xxwtiancai/AgentKernel/tree/e9a985bcbb3a852ad900545e4b1bf1ae18300d3d)，根导出和 coordination 子入口 | v1 开发预览对比同仓候选包。保持旧示例与类型原样消费，不给 v1 虚构持久化 | [Node 18、24，Python 3.10、3.13](../../../../.github/workflows/embed.yml)，[Go 1.24](../../../../go.mod)。Node 18 保留非 SQLite 入口。Node 24 验证本地持久入口 |
| B2 | [Paseo 45e16b0b](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c)，以源码和锁文件构建 daemon、SDK、插件和协议 | [0.22.4 对应 c0accf57](https://registry.npmjs.org/@getpaseo%2fcli/0.22.4) 做独立兼容和 B5 升级。主仓包号虽为 0.23.1，[npm 0.23.1](https://registry.npmjs.org/@getpaseo%2fcli/0.23.1) 的 gitHead 是 3f6ccb69，不等于主 SHA | Node 24，主仓要求 [≥22.16](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/package.json#L182-L185)。旧版按原安装清单。两版分别做 A/B，不混装。见 [Paseo 证据](../coverage/paseo.md) |
| B3 | [T3 Code d162d2b4](https://github.com/pingdotgg/t3code/tree/d162d2b47b5fcc405cb5aea78ade8af5dca27faf) | [6253b6a6](https://github.com/pingdotgg/t3code/tree/6253b6a679585c9931a616c56bdec67407a66060) 同号快照保留。B5 另用 [v0.1.17](https://github.com/pingdotgg/t3code/releases/tag/v0.1.17) 的 [7d83e0ca](https://github.com/pingdotgg/t3code/tree/7d83e0cad934e53da313b1e4e410695d9706669d)。旧包内部版本 0.1.16，按提交取样 | [Node 26.15.1、pnpm 12.26.0](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/package.json#L76-L80)，兼容版按各自工具链。远端结果接替须经过外层事件，见 [T3 Code 证据](../coverage/t3code.md) |
| B4 | [Orca 8a238481](https://github.com/stablyai/orca/tree/8a238481be32889e88b0c8c1abe4bb4049069fea) | [e3e8f976](https://github.com/stablyai/orca/tree/e3e8f976150979cdfd35a073e2a5e4d06b89ed4d) 同为 1.4.214，保留原回归。B5 用 [1.4.210 的 4a5afd70](https://github.com/stablyai/orca/tree/4a5afd70a3db16f1cd546458e070681a4eb0da18)，核对显式 ack 到默认消费的变化 | [Node 24、pnpm 12.18.0](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/package.json#L441-L444)，Electron 45.8.2，主进程和 CLI 真实通信、PTY、远端双节点分测。见 [Orca 证据](../coverage/orca.md) |
| B5、B6 | B5 采用上述三个版本对。B6 采用[来源清单](../coverage/sources.md)的 P06、P09、P48、P52、P58、P59 | 旧版与新版各自比较 A 和 B 实现相同变更的成本。不得把两个版本的行为差直接算成包收益 | 进程内与多进程、开源客户端与收费服务、源码与已发布包分层记录。受限实现不得进入依赖或夹具 |

### G0-03 的版本复核

2026-12-30 另按上游默认分支当次提交对照 [Orca 04582f90](https://github.com/stablyai/orca/commit/04582f909881a77c161fa5b5571a3811b9fe7857)、[Paseo 0deec5bb](https://github.com/getpaseo/paseo/commit/0deec5bb39154232aab4ad9b183c53aae33e10b6) 和 [T3 Code 8083cb16](https://github.com/pingdotgg/t3code/commit/8083cb16814ee2ec8a68a47ce427a0aec2dca225)。从各主样本和对照提交的官方源码归档按路径取文本，核对调用者、选择、提交、恢复和上游用例。按主样本逐家记录 [OR](../coverage/orca.md#replacement)、[PA](../coverage/paseo.md#replacement)、[TC](../coverage/t3code.md#replacement) 入口族。每页末尾的版本差异独立追加。主实验与 B5 兼容样本不漂移。不同提交只用各自的原生和接入版配对。新行为在对应版本复核，不得以旧版不支持抵销。未按新版本实测不声明兼容。

[G0-03 逐文件证据索引](scheduling-sources.tsv)按三家替换小节和 K 表中的固定源码链接，取仓库与相对路径去重。每行列出同一文档行出现的责任标识、两版引用行和按完整文件字节计算的 SHA-256。引用行从 1 起算，区间含两端。短横线表示该列无引用、无对应责任编号或无同名文件。同行不证明语义等价，文件有变动也不能直接判定调度行为改变。逐文件对比只作定位，交付分母仍按决定及其分支核对。

每家封存三类实际交付材料。L1 的可逆开关补丁独立核算，L2 交付可应用到主版的完整迁移补丁、核对清单和兼容的原生交还构建。L3 独立消费项目校验默认驱动。没有官方合并或安装授权时明确标为维护方提供的候选补丁，禁止对外宣称官方采纳。

### G0-04 代码抽取调查

当日重新取得三家上游默认分支，按 [Orca faf4cfd4](https://github.com/stablyai/orca/commit/faf4cfd42153e7c22611b00efa8c14372161de95)、[Paseo 4a1135fb](https://github.com/getpaseo/paseo/commit/4a1135fbc818140c18f9cfa31dee34e808dfc532)、[T3 Code eaebd91f](https://github.com/pingdotgg/t3code/commit/eaebd91fdbf85a79f561d57003ef8ee526272f5f) 与各自同一固定主版逐项比较。G0-03 的增量样本和 B5 升级对照完整保留，新增样本只说明抽取位置和版本差异。不得跨版本拼接功能、源码或运行成绩。

对公开入口、裁出的函数体、需改写的策略和留在宿主的调用分别登记。复核[逐符号证据](source-reuse.tsv)时用同一提交的 Git 文件字节和[语法口径](../reuse.md#origins)。声明字节相同也要复核其上游常量、输入形状、调用者和测试。公开发行物另验安装，尤其不能把 Paseo 工作流包的版本号与宿主提交画等号。

**可重复的版本标识。** 每个未来构建先保留提交、子模块与锁文件摘要、补丁、包完整性值、操作系统和架构、runner 镜像版本、工具链精确版本、SQLite 实际版本、数据库参数、协议及能力协商结果。大版本矩阵内补丁版本首次制备时锁死，同一比较区组不滚动更新。每组用从同一无密钥输入生成的两个独立副本。G8 以最终候选及其各语言、各平台产物摘要清单重测。任何替换单独编号，旧结论仍只归旧构建。

**许可与回退。** 保留各自原生发行方式和商标边界。Paseo 自有 Apache-2.0 部分、T3 和 Orca 的 MIT 范围只作逐文件核对起点。专属补丁随对照保存，不预设上游合并。Claude Code 按安装包声明单列，禁止把客户端二进制或凭据打入包。没有新增依赖授权。外部组件在既有宿主内调用或作为隔离对照，不能静默变成包依赖。

**三种回退分开验。** 先在同一宿主 SHA 停用 AgentKernel，交还未决动作、保留用户数据，再回退包版本并重读新旧记录。宿主跨版降级另做隔离试验，校验权限、数据和历史。Paseo [降回旧版会失去部分访问控制](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/docs/data-model.md#L15-L25)。旧版只用隔离合成副本。禁止拿降低权限约束的降级当作成功回退。不能安全读写时保留冻结、计相应试验失败。不能用重置数据库恢复可用性。

## 真实模型、协议与运行条件

- [旧作业 52640946119](https://github.com/xxwtiancai/AgentKernel/actions/runs/52640946119)在 77609df 上通过 `paseo-probe`。当前[入口](../../../../integrations/paseo/experiment/run.mjs#L17-L49)查询版本、关闭工具、执行回声并检查探针参数。[工作流](../../../../.github/workflows/agent-clients.yml#L72-L103)即使选择另一参数也走同一入口。它不包含双客户端模型任务。工作区未跟踪的服务、计量和判分草稿不能进入干净构建的分子或分母。
- 受控客户端固定 [Codex 0.180.0](https://registry.npmjs.org/@openai%2fcodex/0.180.0) 与 [Claude Code 2.1.150](https://registry.npmjs.org/@anthropic-ai%2fclaude-code/2.1.150)。另测 [Gemini CLI 0.74.1](https://registry.npmjs.org/@google%2fgemini-cli/0.74.1)。三家均须从宿主启动真实客户端，不能用提供方名字推断所用模型。需要特定提供方的专项另行验证。
- **Paseo 的版本限制。** [固定版 MCP 说明](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/mcp.md#L25-L30)和[版本判定](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/providers/claude/model-manifest.ts#L579-L597)表明固定的 Claude Code 2.1.150 低于外部 HTTP 或 stdio MCP 注入所需的 2.1.326。保留原版本和两侧对照，在 SDK 内置通道核实报告工具实际注册与来源。外部注入用例须另用双方相同、满足条件的版本配对加测，不替代原任务。若内置通道缺可信关联，HP15 仍未通过。
- 开放模型通道候选为 [Ollama v0.40.26](https://github.com/ollama/ollama/releases/tag/v0.40.26) 的 Linux amd64 包，SHA-256 为 `af4d3fd9162092b20626fcf1c28903d45fffe4b32a58a10343121467122a802d`。[qwen3:4b-instruct-2507-q4_K_M 清单](https://registry.ollama.ai/v2/library/qwen3/manifests/4b-instruct-2507-q4_K_M)原始响应 SHA-256 为 `0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0`。仅查元数据。两者分别约 1.76 GB 压缩包、2.50 GB 模型层，不能据此推断解包空间或峰值内存够用。
- [Codex 路由](https://docs.ollama.com/integrations/codex)和 [Claude Code 路由](https://docs.ollama.com/integrations/claude-code)有官方指引。G2 先分别核对固定客户端的工具调用、宿主传参、上下文、取消、结构化回报和完整计量。仅端点应答不通过。不能满足则标 E4 受阻，官方端点不自动启用，另保留未测列。
- [协议验收](../../../roadmap/agentkernel-v2-capabilities.md#m10)按 ACP v1 子会话、A2A 生命周期、MCP Tasks 扩展、AG-UI 快照分别计。冻结文义及读取日期，执行前保存协商版本、规范摘要与实际报文。无对应能力时验证安全拒绝，未完成的功能仍需另外提供合格实现。

## 资源与安全预算

以下是本次选定的试验上限和失败条件，尚无跑分。依据[公开仓库 runner 规格](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)，标准 Ubuntu x64 标称 4 核、16 GB 内存及 14 GB 存储。实际以作业启动时可用量为准，先留操作系统和取证空间。相同区组必须使用同规格环境。不同操作系统、模拟设备和真机结果不能互抵。

| 负载 | 环境、限额及期望 | 触限处理 |
|---|---|---|
| 纯决定、驱动、恢复 | ubuntu-24.04，Node 24 本机 SQLite 单库，PostgreSQL 参考按 17 主版本固定补丁。每作业 30 分钟，2 个数据库竞争进程作为最小冲突样本。额外多进程压力独立分组 | 单个有界轨迹最多 1,000 个决定步。无外部等待时，最后一个先决条件满足后 100 步内须有进展。恢复后 60 秒内给出已核对或明确的人工待办。确认可用时必须完成，不得以待办替代 |
| 三家真实接入 | 每家单独制备、保存摘要。单个无模型用例最多 5 分钟，每作业 60 分钟。终端与桌面包含真实交互，跨机两节点和移动端分别登记设备与网络隔离 | 单次连接等待 30 秒，重连最多 2 次，超过即失败或环境阻塞。仅一节点、缺主机或缺真实设备不得标跨机或真机通过 |
| 模型任务 | 每侧每完整任务 20 分钟、最多 24 个模型请求，单请求上下文 32,768，累计输入 262,144、输出 32,768 token。每对独立作业，沿用 55 分钟上限，准备与取证合计最多 15 分钟。失败也记成本 | 超时、超预算、客户端不支持、缺计量分别登记。不得跨组借额度或无说明换后端。付费调用预算为零，超出已授权免费条件即停 |
| 压力与 G9 | 按验收表的任务量、并发和冷热组合。单次最多 10,000 个在队任务，额外第 10,001 个测显式背压。每侧每个非模型计量分片最多 10 分钟，单作业 60 分钟。O1 实际模型按上一行单独预算，每批视作一个受控任务。受测进程树 RSS 上限取 10 GiB 与可用内存 75% 的较低者，磁盘保留 2 GiB | 分片内未按期完成记截尾，超资源记录为失败。维持原样本量，不能把单个作业时限当作减少重复数的理由 |

按 [GitHub 安全建议](https://docs.github.com/en/actions/reference/security/secure-use)将取源、非可信执行、判分分开。Runner 标签不能充当沙箱。候选生成的代码不得接触控制令牌、真实业务、其他作业缓存和隐藏期望值。付费、授权、设备与隔离能力不能通过时保留阻塞，不能改到用户电脑运行。所有作业仅为未来设计，本阶段无触发。
