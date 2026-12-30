# G0-02 · 原版宿主只读核查

[审查总账](README.md) · [版本基线](../evidence/baselines.md) · [入口反查](reverse.md)

**取证日 2026-12-30。** 本次授权允许核查已有原版宿主。只在本机已安装的 Orca 读取原生声明和清单，其余两家核对主提交、官方目录与原版发行包。记录只用于界定接口、适用条件和后续断言。未修改配置、启用插件、建立配对、运行模型或接入 AgentKernel。未获有效用户目录的组合仍为未核。

## 可以复算的结果

| 入口与版本 | 直接观察 | 可用于设计的结论 | 不能推断 |
|---|---|---|---|
| [Orca](orca.md) 本机 1.4.324，主样本 8a238481 | `orca --version` 与应用清单一致。`agent-context --json` 的 schemaVersion 为 1，有 463 个公开命令。[编排子集](orca-cli.tsv)有 30 条、326 个命令与参数名组合 | 与主版排除隐藏项后的命令、参数序列逐项一致。另保留两个隐藏声明及 66 个 RPC 的独立准入规则 | 不能把本机版本换作 B4 主提交，也不能据名称一致判定运行时权限与效果相同 |
| Orca 本机已运行宿主 | `agent installed` 返回 14 项，包含 Claude、Codex、Gemini、Pi。插件清单 2 项均为内置数据插件，未声明命令、钩子或 MCP 服务。本机 MCP 配置清单 0 项 | 当前安装能提供本机公开命令对照。未发现可观察的已启用外部工具样本 | 不能证明各工具能正常启动、完成登录或调用模型。不能将空配置解释为不支持 |
| Orca 环境和主机 | 已保存的配对环境 0 个。默认 host list 显示本机及一个未连接 SSH 目标 | SSH 目标和配对服务器是不同寻址方式。此次没有连接该目标或查询远端运行 | 无法替受限 peer 验证配对代次、可见对象或设备权限 |
| [Paseo](paseo.md) 主样本 45e16b0b | [71 个内置名及权限](paseo-tools.tsv)逐项对应[固定参考](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/public-docs/reference/mcp.md)、注册源码及 0.22.4、0.23.1 的服务器发行包 | 40 个可用于两个域，31 个仅 Agent。外部 MCP 三个预设静态为 14、27、40。交互 Agent 特定默认条件下有 47 项，见分支表 | 本机没有发现已安装且可读取的 Paseo。没有该主提交下双账号、插件服务与受限成员的动态目录 |
| [T3 Code](t3code.md) 主样本 d162d2b4 | [105 项反向表](t3code/tools.tsv)含 104 个常规声明和一个独立注册。与官方 v0.1.18 macOS 发行物的名称核对，发行标签与主提交分别计 | 按冻结条件分别列父线程、子线程、外部、配对、两种延迟发现和直接连接的预期可见子集 | 本机没有发现已安装的 T3。发行物包含符号不代表某次协商会暴露它。无法据此验证登录、动态搜索缓存与实际设备上限 |

本机的调查结果只保留计数、固定命令名和标志等非敏感元数据。未留存主机名、目标地址、插件来源、用户标识、密钥、消息、终端内容或工作树名。公开命令清单按名称排序、每名一行、末尾 LF 的 SHA-256 为 `d4500d370e35716680b94922f6890c8a2439dc423bf15e933dc4ae8f29117a59`。编排子集独立复算见 [Orca 记录](orca.md)。

## 不能为了观察而改变被观察对象

以下是核查后确认的限制。命令名、读权限或 HTTP 方法不能单独证明零写。多次结果相同也不能排除首次读取改变状态。

- Orca 这次读过 `status`、`agent-context`、`agent installed`、`environment list`、`host list`、`plugin list` 和 `mcp list` 的元数据。未读信箱、任务正文、运行日志或触发模型发现。固定主版[插件清单](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/plugins/discovery/plugin-client-list.ts#L47-L55)在系统开启时允许[修复锁文件](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/plugins/installation/plugin-install-lockfile-store.ts#L71-L79)。本机相应锁文件最后修改于 12 月 8 日，早于本次调查。没有证据显示该文件被改写，不能据此断言整个客户端零写。后续只读对照禁止另发插件列表请求。角色注入时的[状态查询](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/cli/runtime/status/status-caller.ts#L11-L25)也不是通用观察点。
- Paseo 的[外部凭据核验](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/mcp-server/internal/credential-store.ts#L199-L256)可写使用时间。内部发现可刷新插件工具。具有 workspace.read 的订阅操作也能改变持久状态。
- T3 的[配对认证](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/auth/EnvironmentAuth.ts#L1739-L1787)可能续期。搜索可改变延迟目录。不能以额外搜索、再次读取最终结果或启动下载器来补证。

## 仍缺的最小有效证据

取证模板分别列出正常成员、受限成员、服务身份和已配对设备。按宿主实际支持的角色和权限组合核对。可以使用等价官方目录及完整的条件规则证明，不要求创建新账号或硬凑四份实时快照。对未提供某类主体的宿主，需给出明确的不支持声明及拒绝行为，不能用管理者结果替代。优先用已有脱敏导出或既有协商回执。每份必须标明宿主构建、提供方版本、匿名角色、作用域、插件与策略代次、目录是否完整、每个入口的可见性和拒绝依据。对未返回、无权限、未安装、未启用、分页不完整和提供方不支持分开记录。

- Paseo 核同一工作域的双账号、服务代理、会话级禁用与预审批。登记工具通道提供的入队来源字段及限制，实际交换两份报告的验证留给 G2a、G2 和 G6。
- T3 核同项目不同身份和配对链路，区分原本就已加载和搜索才可见，保留设备和原生子项的只读状态。
- Orca 核实际授权的手机、受限 peer、插件与终端组合。登记审批和终端各自的权限条件。断线后旧按压不得生效留到 G6 实测。

这些是 G0 原生能力的证据条件。接入前后的动作差异、双委派故障和三家成本试验仍在 G1 以后的各自阶段。没有原版证据不得追认开工。
