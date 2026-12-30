# U03 · 九份 JSON 与三份 YAML 接口声明

[核查总账](README.md) · [逐操作索引](api-surfaces.tsv) · [原有判据](delivery.md) · [Coder 与 Warp 反查](hosted.md)

2026-12-30 按原项目固定提交核对九份 JSON 和[另三份 YAML](yaml-operations.tsv)。只读声明与公开类型，没有向端点发请求。P07 仅核对公开 API 描述，不取受限实现。以下是 E0 条件与追加断言，沿用原模块号。表内声明不证明某个部署已启用、调用者有权操作或返回结果可用。

## 九份 JSON 的分母与复算

| 来源 | 项目与固定文件 | info.version | 路径 | 方法记录 | 文件 SHA-256 前 16 位 |
|---|---|---|---:|---:|---|
| A1 | P07 [Packages/Shared/CmuxAPIClient/Sources/CmuxAPIClient/openapi.json](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/Packages/Shared/CmuxAPIClient/Sources/CmuxAPIClient/openapi.json) | 0.1.0 | 1 | 1 | e1f695f62431e248 |
| A2 | P07 [web/openapi/openapi.json](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/web/openapi/openapi.json) | 0.1.0 | 1 | 1 | e1f695f62431e248 |
| A3 | P30 [docs/reference/schema/openapi.json](https://github.com/gastownhall/gascity/blob/828eafece0cfbd19083226b94a37a8be68182d8b/docs/reference/schema/openapi.json) | 0.1.0 | 137 | 175 | 4d07071af85808e5 |
| A4 | P30 [internal/api/openapi.json](https://github.com/gastownhall/gascity/blob/828eafece0cfbd19083226b94a37a8be68182d8b/internal/api/openapi.json) | 0.1.0 | 137 | 175 | 4d07071af85808e5 |
| A5 | P37 [packages/protocol/openapi.json](https://github.com/anomalyco/opencode/blob/48847441809689c7e1362a3ac657a4d7a0034fa7/packages/protocol/openapi.json) | 0.0.1 | 176 | 217 | 73fbdc111e4a72fb |
| A6 | P50 [sandbox-agent/docs/openapi.json](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/docs/openapi.json) | 0.5.8 | 59 | 71 | 6d985d2016f6d5da |
| A7 | P50 [sandbox-agent/frontend/packages/website/src/openapi.json](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/frontend/packages/website/src/openapi.json) | 0.4.2 | 59 | 71 | 692b8d17f460cb7c |
| A8 | P57 [docs/scripts/gateway-api/openapi.snapshot.json](https://github.com/mastra-ai/mastra/blob/9801c3edbf9c9b36b098e771561280862919a988/docs/scripts/gateway-api/openapi.snapshot.json) | 2.0.0 | 28 | 32 | 205e5c7e4eafcbac |
| A9 | P57 [packages/deployer/src/server/openapi.json](https://github.com/mastra-ai/mastra/blob/9801c3edbf9c9b36b098e771561280862919a988/packages/deployer/src/server/openapi.json) | 1.0.0 | 24 | 28 | c1a4e2745194559c |

逐份枚举 `paths` 下 get、put、post、delete、options、head、patch、trace。索引按项目、来源文件、路径模板、方法取键，保留基址、`operationId`、声明的响应和来源行号。每行另列负责的模块、首验阶段与交付判据。G7 补齐真实入口，G8 同候选复验。判断重复时先比原文，再比请求、响应及引用组件。

- 九份原件共 622 条来源路径、771 条来源方法。按项目与路径去重为 425 个路径，加方法后为 524 个组合。去重只为比较差异，不能减少各来源的检查。
- A1 与 A2、A3 与 A4 各自逐字节相同。A6 与 A7 的 `paths` 完全相同，版本与组件有差异。A8 是推理网关，A9 是部署端，需分别对照。A8 原件只有一行，按路径、方法和操作名定位。
- `安全声明` 的“操作未要求”仅指该操作声明空 `security` 数组。“无全局声明”表示两层都未列方案。两者都不能推断匿名可用、不会产生副作用或允许机器代理人操作。真实授权要在宿主独立查证。

## 追加到现有验收的分支

| 对应项 | 已核实的目录差异 | 正反例与外部观察 |
|---|---|---|
| P07 · M17.1 | [个人套餐](https://github.com/manaflow-ai/cmux/blob/80801f653fd928f7f154e7702548d808d4c270b8/Packages/Shared/CmuxAPIClient/Sources/CmuxAPIClient/openapi.json#L13-L28)同时返回套餐族和个人订阅，个人方案可空 | 读取本人信息只作权限输入。不可从套餐族推断个人档位、工作区权或跨机器访问。证据不保留用户标识或邮箱 |
| P30 · M07.3、M04.4 | [请求结果](https://github.com/gastownhall/gascity/blob/828eafece0cfbd19083226b94a37a8be68182d8b/docs/reference/schema/openapi.json#L51880-L51923)需同一次 202 的请求号和事件游标。日志过期也可返回 404 | 创建、发送、提交各在断流后重读，独立验证待定、成功、失败和未知。查空、错游标或未知均不允许另起一次写入 |
| P30 · M07.2、M09.4 | [会话操作](https://github.com/gastownhall/gascity/blob/828eafece0cfbd19083226b94a37a8be68182d8b/docs/reference/schema/openapi.json#L55271-L55289)按主体和键去重。[撤销](https://github.com/gastownhall/gascity/blob/828eafece0cfbd19083226b94a37a8be68182d8b/docs/reference/schema/openapi.json#L55636-L55650)对执行中与待执行项不同 | 新建 201，同请求再提 200，异载荷或不支持的操作拒绝。执行中的取消只记意图，核实终态才释放。旧版操作不能由另一通道撤销 |
| P30 · M09.4、M05.3 | [stop](https://github.com/gastownhall/gascity/blob/828eafece0cfbd19083226b94a37a8be68182d8b/docs/reference/schema/openapi.json#L57018-L57034)可关闭 Codex 旧轮后台终端，`interrupt_now` 保留这些终端。[kill](https://github.com/gastownhall/gascity/blob/828eafece0cfbd19083226b94a37a8be68182d8b/docs/reference/schema/openapi.json#L54750-L54766)与[close](https://github.com/gastownhall/gascity/blob/828eafece0cfbd19083226b94a37a8be68182d8b/docs/reference/schema/openapi.json#L54567-L54584)也有不同终态。[唤醒](https://github.com/gastownhall/gascity/blob/828eafece0cfbd19083226b94a37a8be68182d8b/docs/reference/schema/openapi.json#L58485-L58501)的两类 409 可能分别已记账或未写入 | 比对保留服务、休眠、永久关闭与未确认写入。不得用破坏范围较大的命令替代单轮中断。读回唤醒依据，不能遇 409 都重投 |
| P37 · M04.4、M09.4 | [排队](https://github.com/anomalyco/opencode/blob/48847441809689c7e1362a3ac657a4d7a0034fa7/packages/protocol/openapi.json#L2432-L2450)后[等待本进程空闲](https://github.com/anomalyco/opencode/blob/48847441809689c7e1362a3ac657a4d7a0034fa7/packages/protocol/openapi.json#L3198-L3214)，[中断](https://github.com/anomalyco/opencode/blob/48847441809689c7e1362a3ac657a4d7a0034fa7/packages/protocol/openapi.json#L4804-L4827)可选择继续待办。[后台作业取消](https://github.com/anomalyco/opencode/blob/48847441809689c7e1362a3ac657a4d7a0034fa7/packages/protocol/openapi.json#L16002-L16024)可静默 | 同一会话两个请求逐项核实结果。测本地无运行、部分输入待追加、停止后仍有队列和静默通知。空闲或没有通知不证明成功 |
| P37 · M06.3、M12.1 | [GET 兑换配对码](https://github.com/anomalyco/opencode/blob/48847441809689c7e1362a3ac657a4d7a0034fa7/packages/protocol/openapi.json#L98-L121)会建立授权。[持久终端连接](https://github.com/anomalyco/opencode/blob/48847441809689c7e1362a3ac657a4d7a0034fa7/packages/protocol/openapi.json#L13684-L13746)可指定观察、控制和接管 | 只读阶段不兑换、不附着。后续以观察身份核对输出并拒绝输入。不能靠省略角色得到默认控制权 |
| P50 · M10.1、M17.2 | A6 的 [MCP 设置](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/docs/openapi.json#L5036-L5119)有三个未解析本地引用。A7 的[组件声明](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/frontend/packages/website/src/openapi.json#L5277-L5322)与[同提交服务端类型](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/server/packages/sandbox-agent/src/router/types.rs#L252-L289)提供交叉依据 | 分验字符串与数组命令、HTTP 与 SSE、OAuth 配置与禁用。遇未知模式或未补齐的契约先阻止该配置写入。不得把另一版生成的客户端直接当作当前版通过 |
| P50 · M12.5、M09.4 | [桌面流信令](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/docs/openapi.json#L2166-L2185)还可能传递输入。[进程停止](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/docs/openapi.json#L3430-L3453)可限时等退出，[移除记录](https://github.com/rivet-dev/agents/blob/7a46bf33b00d230b1ec60bf55cbbb5e528184c55/sandbox-agent/docs/openapi.json#L3128-L3150)可拒绝运行中对象 | 分开核对连通、观看和实际输入控制。停止响应后继续查进程。仍存活时禁止回收记录或放行冲突工作 |
| P57 · M10.1、M18.3 | A8 的 `listModels` 按匿名、区域和策略筛选。`getResponse` 未必保留首发计费。A9 的[工作流执行](https://github.com/mastra-ai/mastra/blob/9801c3edbf9c9b36b098e771561280862919a988/packages/deployer/src/server/openapi.json#L228-L249)是不同入口 | 分测同模型不同身份与同响应再次查询，保留首发实际费用。缺金额记未知，不能从目录或部署端工作流成功推断模型可用 |

A6 中 `McpCommand`、`McpOAuthConfigOrDisabled`、`McpRemoteTransport` 均被直接引用却未在组件中定义。A7 另有这三项及其引用的 `McpOAuthConfig`。逐段解引用九份文件内的本地 JSON 指针，未发现其他未解析本地引用。这里只核对引用存在性，运行时的版本协商、校验规则与最终授权仍要独立验收。

## 补查三份 YAML 接口与表外入口

[977 行声明及同版绑定](yaml-operations.tsv)按来源、方法和路径保留，另存 operationId、列出的响应、鉴权声明、最低控制要求及两个定位。它们与前九份 JSON 分开。Y1 至 Y3 逐行追加到原项目和模块，G5 核契约，G7 核实际入口，G8 复验。表中列的是每项至少应验的权限或效果，不能代替完整业务分支。

| 来源 | 固定声明与同版对照 | 路径 | 方法 | 文本模式命中 | SHA-256 前 16 位 |
|---|---|---:|---:|---:|---|
| Y1 · P13 | [外部 Agent API](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/externalagent/apiv1/openapi.yaml#L1-L13)与 [Go 接口](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/externalagent/apiv1/contract.gen.go) | 31 | 51 | 50 | 30d5b7c97a682277 |
| Y2 · P31 | [本机守护进程](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/backend/internal/httpd/apispec/openapi.yaml#L1-L10)与[前端类型](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/frontend/src/api/schema.ts#L1-L18) | 488 | 576 | 423 | d7ddbfa394d3d4ed |
| Y3 · P31 | [Cloud 公开合同](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/contracts/cloud/openapi.yaml#L1-L15)与[云端类型](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/packages/cloud-client/src/schema.ts#L1-L16) | 287 | 350 | 261 | d903ff4ff8942658 |

**复算。** 读取 YAML 顶层 paths 的全部 HTTP 动词，保留路径模板，跳过路径层的 parameters 字段。Y1 与生成接口的方法与路径集合对比。Y2、Y3 另比较 TypeScript 路径对应的操作名。三组分别双向差集为零。旧文本模式在这三份原件只命中 734 个 operationId，漏 243 个，已按完整 paths 补回。该核对限于声明与绑定，未验证组件、实现或授权。P56 两份[工具示例](https://github.com/google/adk-python/blob/16cba76fc36b4ebdde971e68477272707ee8a4ca/contributing/samples/integrations/authn-adk-all-in-one/adk_agents/agent_openapi_tools/openapi.yaml#L15-L21)和[酒店服务](https://github.com/google/adk-python/blob/16cba76fc36b4ebdde971e68477272707ee8a4ca/contributing/samples/integrations/authn-adk-all-in-one/hotel_booker_app/openapi.yaml#L15-L21)、P62 [问候示例](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/docs/.well-known/openapi.yaml#L1-L14)不计入宿主操作。作为外部工具样例保留，不能凭此给协作平台增加酒店预订责任。

### 不可合并的结果

- **Y1、P13.U01 至 U03、M17.2。** [已授予的权限与有效操作](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/externalagent/apiv1/openapi.yaml#L427-L443)按令牌、工作区和所有者当前权限复核。[消息收据与停止](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/externalagent/apiv1/openapi.yaml#L2862-L2898)分别绑定客户消息号、会话实例及预期轮次。accepted 不证明完成，not_found 不能触发盲发。对[普通澄清](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/externalagent/apiv1/openapi.yaml#L1495-L1511)应验唯一胜出答复，不得凭此代答工具批准。
- **Y2、Y3、P31.U01、M17.2。** [本机停止单轮](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/backend/internal/httpd/apispec/openapi.yaml#L21827-L21855)的 204 不能证明全部后台进程已退出。按[原生命令说明](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/docs/cli/README.md#L642-L665)分测设备只读、云账号与 API key。只读设备可看但不能发信、启动、停止或键入。云端 send 不提供 steer。分享、撤销分享或列分享要登录并依赖本机服务，不能拿 API key 替代。
- **Y3、P31.E01、M02.5、M07.2。** 350 条中按声明继承或覆盖分别为 304 条 bearerAuth、34 条 workerAuth、3 条主机证明备选组合、9 条显式空数组。空数组不证明匿名可操作。[启动票据](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/contracts/cloud/openapi.yaml#L9377-L9406)一次性兑换。新代次接回旧代次的工作时，[尝试号递增](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/contracts/cloud/openapi.yaml#L9484-L9501)。空队列另验 HTTP 200 且 `turn` 为 null。重复[完成回调](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/contracts/cloud/openapi.yaml#L9548-L9585)须区分原尝试已完成、被中断及其他代次占有，最后一种返回冲突。不得把过期持有者当成新尝试。
- **Y3、M16.2、M12.3。** [终端票据与连接](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/contracts/cloud/openapi.yaml#L8413-L8478)按类别及实例核对。迁移时能看终端不代表重启了 Agent。有人持有或排队等待输入权时，连接可保持而输入被拒。分别核对输入号、确认与拒绝。不得为观察额外兑换一次性票据或建立连接。

### P31 的未决差集

Y3 的双向比较只针对生成代码。固定主版的[覆盖记录](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/docs/documentation-coverage.md#L58-L62)将云端目录列为子集，[客户端说明](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/packages/cloud-client/README.md#L50-L57)还列出明确排除项。2026-12-30 查阅时 [#6220](https://github.com/OrchestratorInc/agent-orchestrator/issues/6220) 已关闭。工单状态不能替代同版路由清单。

| 记录 | 公开证据 | 归属与关闭标准 |
|---|---|---|
| P31 · desktop | [构造目标](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/frontend/src/main/cloud-desktop-proxy.ts#L56-L62)及[配置和身份检查](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/frontend/src/main/cloud-desktop-proxy.ts#L312-L321)可到会话下的 desktop 子路径。[上游测试](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/frontend/src/main/cloud-desktop-proxy.test.ts#L77-L85)含 stats | M12.1、M16.3、F11。独立核目标组织、会话、连通与操作权。配置不符或无有效身份时不提供入口。缺服务端有效目录 |
| P31 · agent-browser | [浏览器代理](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/frontend/src/main/cloud-agent-proxy.ts#L68-L86)、[传输用例](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/frontend/src/main/cloud-agent-proxy.test.ts#L212-L225)与[升级用例](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/frontend/src/main/cloud-agent-proxy.test.ts#L266-L275)涉及查看、上传、下载和实时连接 | M12.4、M11.5、F11。查看与文件读写分别查权限，凭据更新后不能沿用旧身份，不能由一条成功推断整族可用。缺服务端有效目录 |
| P31 · 本地认证 | [开发限制](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/frontend/src/main/cloud-auth-local.ts#L1-L12)、[回环复核](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/frontend/src/main/cloud-auth-local.ts#L143-L161)、[尽力注销](https://github.com/OrchestratorInc/agent-orchestrator/blob/9a816a3bbee095bdfba2bade347184daf0a520d2/frontend/src/main/cloud-auth-local.ts#L250-L269) | M17.1、M17.4。只计开发回环分支，不算托管端。非回环不可发请求，退出本机不证明远端撤权成功 |

前两族均不在该版 Y3 的 paths 与生成类型中。必须独立登记客户端发起和有效服务端操作。G0 需该版本的官方范围说明、可用部署脱敏清单或等价证据，逐个判定受支持、受限、未启用或不支持。G0 核对授予条件和可见目录，实际强制及执行效果留到相应交付阶段验证。无需获取私有服务端实现。
