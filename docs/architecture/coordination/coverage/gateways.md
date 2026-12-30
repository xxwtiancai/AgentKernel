# U03 · KanDev 与 OpenClaw 注册入口反查

[核查总账](README.md) · [P13 原要求](../../../roadmap/agentkernel-v2-projects.md#p13) · [P43 原要求](../../../roadmap/agentkernel-v2-projects.md#p43) · [能力与平台](../../../roadmap/agentkernel-v2-capabilities.md)

2026-12-30 固定两组可以逐名核对的原生声明。KanDev 的 120 个静态 MCP 名称按来源去重，OpenClaw 的 603 个核心 RPC 定义按权限与是否公告分组。目录中的辅助操作也保留，防止把额外的主机管理权限误配给协作角色。两张表的行数不计为功能数。编号 U 是新增必验行为，S、C、R、X、E 仍分别验收。

**证据边界。** 以下均为静态 E0。没有向服务实际发送目录请求、审批、操作或探测。反查对象为固定版本的下列注册集合。运行时插件的安装和授权、设备、对外服务及相同符号的其他客户端差异没有据此通过。未登记到这些注册表的 CLI、UI 和集成入口仍须独立核查。

## P13 · KanDev

版本 [8c3c89b0](https://github.com/kdlbs/kandev/tree/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053)。从[工具包归属表](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/profile/builtin_catalog.go#L9-L106)出发，按 [9 种执行上下文](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/profile/profile.go#L26-L38)追到[工具装配](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/builtin_registration.go#L9-L95)、[协调者注册表](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/coordinator_tools.go#L13-L89)、[项目角色](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/project_tools.go#L13-L126)及[外部消息](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/external_task_message.go#L17-L71)。内部标识按完整名称区分，传输别名另记。

### 注册选择与权限

| 上下文 | 如何取得实际子集 | 反向核对 |
|---|---|---|
| kanban-task | [Core](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/core_registration.go#L15-L97) 包含发现、任务、依赖、执行、消息查询、计划、复核和仓库等分组。另看 [GitHub、GitLab 和能力开关](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/core_registration.go#L63-L79) | P13.U01、U02、U04、U06。GitLab 允许变更请求关联不等于 GitHub 自动修复报告可用 |
| office-task | 计划、相关任务、步骤完成、移交与任务文档，另受提问与可选包限制 | P13.U05、U06。不能据可移交推导出任务执行权限 |
| configuration | Core 发现、任务及仓库、状态、移交等，另要求配置包 | P13.U06。任务计划与工作流定义分别验证 |
| external | [无实时会话](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L275-L296)，固定 Core 与配置组。外部配置不注册创建自动化。可使用独立消息三件套 | P13.U01、U02、U03。不可从普通跟进推导对所有子任务的控制 |
| automation | 无包清单时用[自动化专用集合](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L1676-L1687)，有清单时按包且保留专用 Core。移除任务删除能力 | P13.U03、U06。显式的权限决定与发问分别判定 |
| coordinator | [无绑定默认 7 项](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/profile/coordinator_policy.go#L184-L199)，有绑定按 13 项白名单取子集，仅注册有处理函数的名称。另看提问能力和实例只读插件 | P13.U06、U07。提案不能直接记为任务已经执行 |
| project-coordinator | 11 个专有名称，另按开关给用户提问。强制委派时按[已验证非空子集](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/profile/profile.go#L40-L100)校验 | P13.U05、U07。不能假定有一般看板的全部能力 |
| project-worker | 2 个专有名称，另按权限提供向直接父项提问。两个项目角色均不注册一般插件工具 | P13.U05。不能代答用户或验收自己的报告 |
| managed-conversation | 不直接注册内置工具。仅允许[已获绑定的插件](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L1501-L1544) | P13.U07。缺绑定或安装身份不符不得给旧工具恢复权限 |

[包清单](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/profile/builtin_descriptors.go#L45-L90)按面分配。Core 必需，配置包在 configuration 必需，其他包按默认、选定与实际能力取交集。显式清单验证失败、上下文或任务号不匹配时不能退回宽松默认。对照[项目角色切换测试](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server_project_mode_test.go#L11-L55)，项目角色还须经过[配置规范化](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L1150-L1168)。[提问分支](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L2345-L2374)中 `post_message_kandev` 还要求[可用的发布器和两项能力](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/post_message.go#L55-L81)。

### 新增判定

| 编号 | 固定行为依据 | 应看到 | 不得发生 | 归属与阶段 |
|---|---|---|---|---|
| P13.U01 | [两类发信](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L1703-L1741)及[外部查询](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/external_task_message.go#L17-L54) | 具名外部会话按用户、session_incarnation_id 和 client_message_id 核对受理，按会话游标另取正文。中断指定 expected_turn_id | 同键换内容、模式或轮次不得另派。查不到记录不推断未执行。外部普通跟进和看板 operation_id 不能混用 | M04.4 · G5 适配 |
| P13.U02 | [直属父停止](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L1743-L1754)与[外部单轮停止](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/external_task_message.go#L55-L70) | 直属父可停止直接孩子的活跃会话，保留后代、工作树和排队项。外部只停止观察到的那轮，清理异步核对 | 旧轮、并行取消、祖父或兄弟越权不得停掉后继。无运行时不变更任务，不用停止回执替代释放 | M09.4 · G5 适配 |
| P13.U03 | [原生权限选项](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L1640-L1660) | 取本次任务、会话、请求代次、待决号及提供方原选项号，按有效决策解除对应等待 | 伪造选项、旧代次或把取消写成拒绝均不生效。工具可见不等于主体获准代答 | M06.2 · G5 适配 |
| P13.U04 | [报告与工作流消息](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L1703-L1741)、[自动修复](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L1772-L1790) | 有权报告只追加记录，保留 request_id、候选及证据版本。自动修复按服务端绑定的当前轮次唯一答复 | 状态报告不排队、不唤醒、不答题。普通 verdict 不得推进步骤，旧轮报告不得结算下一轮 | M04.2 · G5 适配 |
| P13.U05 | [项目报告及返工](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/project_tools.go#L43-L126) | 提交号与载荷重试一致。按最新报告、代次和请求号验收、返工或重试清理。项目笔记按预期修订更新 | 旧报告不能清理新一轮。指定问题不存在时不能退化为返工。同号异载荷拒绝，清理后仍能取获准的产物 | M11.3 · G5 项目适配 |
| P13.U06 | [待启动提示](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L1757-L1770)和[计划覆盖](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L2390-L2407) | 依赖未解除时可更新尚未启动的提示。计划覆盖须核对版本，明显缩短须显式确认 | 启动后修改提示被拒时同批其他字段也不写。跨域计划不能改写自己的计划，超限不部分落盘 | M03.4 · G5 版本与依赖 |
| P13.U07 | [协调者策略](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/profile/coordinator_policy.go#L18-L132)、[按角色过滤](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L1501-L1544) | V2 仅匹配已绑定插件、工具、安装和策略版本，协调者只获实例只读工具。外部插件限实例或工作区只读 | V1 不获得 V2 插件权限。错误范围、重复或超过 256 个引用的绑定拒绝，插件更新后不沿用旧授权 | M17.3 · G5 扩展 |
| P13.U08 | [目录钩子](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L357-L382)、[别名映射](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L397-L432)及[证据发布](https://github.com/kdlbs/kandev/blob/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053/apps/backend/internal/mcp/server/server.go#L710-L735) | 宿主启用命名空间时，仅无同名冲突才去掉后缀。旁路复用原有目录观察结果并检查是否截断 | 不再发一次 tools/list 作为无写观察，它会触发插件同步及目录观察。别名不能覆盖同名插件 | M19.5 · G6 嵌入 |

### 固定 MCP 名称

五个包分别有 60、31、1、3、1 项，合计 96。协调者白名单有 13 项，其中 `list_tasks_kandev`、`get_task_conversation_kandev`、`list_workflows_kandev`、`list_workflow_steps_kandev` 和 `list_repositories_kandev` 已计入 Core。项目两类角色合计另有 13 项，外部另有 3 项。共 120 个不同名称。插件暴露的动态名称另计。以下保留完整拼写，同名复用在上表中按调用上下文验收。

| 注册来源 | 名称 |
|---|---|
| Core | `answer_question_kandev`、`list_pending_questions_kandev`、`list_pending_agent_permissions_kandev`、`resolve_agent_permission_kandev`、`list_canvases_kandev`、`list_workspaces_kandev` |
| Core | `list_agents_kandev`、`get_task_change_requests_kandev`、`manage_task_change_request_kandev`、`update_task_change_request_automation_kandev`、`add_branch_to_task_kandev`、`add_task_dependency_kandev` |
| Core | `add_workspace_sources_kandev`、`archive_task_kandev`、`ask_parent_question_kandev`、`ask_user_question_kandev`、`create_canvas_kandev`、`create_task_kandev` |
| Core | `create_task_plan_kandev`、`delete_task_kandev`、`delete_task_plan_kandev`、`edit_task_plan_kandev`、`get_canvas_kandev`、`get_canvas_state_kandev` |
| Core | `get_task_conversation_kandev`、`get_task_document_kandev`、`get_task_message_operation_kandev`、`get_task_plan_kandev`、`get_task_plan_revision_kandev`、`list_executor_profiles_kandev` |
| Core | `list_related_tasks_kandev`、`list_repositories_kandev`、`list_task_documents_kandev`、`list_task_plan_revisions_kandev`、`list_task_sessions_kandev`、`list_tasks_kandev` |
| Core | `list_workflow_steps_kandev`、`list_workflows_kandev`、`message_task_kandev`、`move_task_kandev`、`publish_canvas_kandev`、`publish_review_findings_kandev` |
| Core | `read_canvas_authoring_skill_kandev`、`remove_task_dependency_kandev`、`report_change_request_auto_fix_outcome_kandev`、`restore_task_plan_revision_kandev`、`set_canvas_state_kandev`、`set_task_title_kandev` |
| Core | `post_message_kandev`、`spawn_session_kandev`、`step_complete_kandev`、`wait_for_event_kandev`、`stop_task_kandev`、`transfer_task_kandev` |
| Core | `update_repository_base_branch_kandev`、`update_task_kandev`、`update_task_plan_kandev`、`update_task_state_kandev`、`write_task_document_kandev`、`list_executors_kandev` |
| Configuration | `create_workflow_kandev`、`update_workflow_kandev`、`delete_workflow_kandev`、`import_workflow_kandev`、`export_workflow_kandev`、`create_workflow_step_kandev` |
| Configuration | `update_workflow_step_kandev`、`delete_workflow_step_kandev`、`reorder_workflow_steps_kandev`、`update_agent_kandev`、`create_agent_profile_kandev`、`delete_agent_profile_kandev` |
| Configuration | `list_agent_profiles_kandev`、`update_agent_profile_kandev`、`get_mcp_config_kandev`、`update_mcp_config_kandev`、`list_shared_prompts_kandev`、`get_shared_prompt_kandev` |
| Configuration | `create_shared_prompt_kandev`、`update_shared_prompt_kandev`、`export_shared_prompts_kandev`、`import_shared_prompts_kandev`、`create_executor_profile_kandev`、`update_executor_profile_kandev` |
| Configuration | `delete_executor_profile_kandev`、`search_settings_kandev`、`describe_setting_kandev`、`get_settings_kandev`、`update_settings_kandev`、`list_settings_resources_kandev` |
| Configuration | `create_automation_kandev` |
| RichOutput | `show_rich_output_kandev` |
| Walkthroughs | `show_walkthrough_kandev`、`get_walkthrough_kandev`、`delete_walkthrough_kandev` |
| Diagnostics | `get_diagnostic_bundle_kandev` |
| 协调者独有 | `get_coordinator_item_kandev`、`list_coordinator_activity_kandev`、`list_coordinator_turns_kandev`、`propose_improvement_kandev`、`propose_message_kandev`、`propose_move_kandev` |
| 协调者独有 | `propose_resume_kandev`、`propose_task_kandev` |
| 项目协调者独有 | `accept_agent_project_worker_kandev`、`cancel_agent_project_cleanup_kandev`、`create_agent_project_worker_kandev`、`get_agent_project_kandev`、`list_agent_project_workers_kandev`、`message_agent_project_worker_kandev` |
| 项目协调者独有 | `read_agent_project_notes_kandev`、`retry_agent_project_cleanup_kandev`、`revise_agent_project_worker_kandev`、`stop_agent_project_worker_kandev`、`write_agent_project_notes_kandev` |
| 项目工作者独有 | `get_agent_project_task_kandev`、`report_agent_project_worker_kandev` |
| 外部独有 | `get_task_message_status_kandev`、`send_task_message_kandev`、`stop_task_session_kandev` |

## P43 · OpenClaw

版本 [a6984072](https://github.com/openclaw/openclaw/tree/a6984072e3502ea49776e25961ea99bbebf4b13d)。逐行取[主描述表](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/methods/core-descriptors.ts#L19-L692)的 554 项和[追加描述表](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/methods/core-descriptors.appended.ts#L10-L96)的 49 项。按方法名去重仍为 603 项。其中 27 项[标记不公告](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/methods/core-descriptor-options.ts#L3-L27)，过滤前允许公告 576 项。[网关清单](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/server-methods-list.ts#L8-L20)再合并已加载通道的额外方法与描述符并去重。插件、已禁用子系统和实际处理器都会影响可调用集。

### 授权路径

1. [主注册表](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/methods/core-method-policy.ts#L18-L75)区分节点、固定操作员权限和动态方法。逐名保留公告位。未公告不推导不存在，已公告也不保证当前加载了处理器。注册描述符时[跳过无处理器项](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/methods/core-method-policy.ts#L79-L152)，并核对节点、门户、工作进程选址与执行环境服务。
2. [操作员权限](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/shared/operator-scope-compat.ts#L11-L30)按明确的包含关系计算。operator.write 能覆盖普通读、语音、定时与会话读写，不替代审批或配对。角色、[会话受限能力](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/shared/session-method-scopes-base.ts#L7-L159)、[参与关系](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/method-scopes.ts#L320-L380)和授权是否仍有效分别判断。不得将配置文件授权向上扩展。
3. [动态分支](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/method-scopes.ts#L100-L189)按方法、参数和插件登记规则判定。`plugins.sessionAction` 读取已登记动作要求。`agent` 区分普通消息和重置。`sessions.github.action` 区分合并和其他操作。`environments.list` 指定 runtimeId 时要求写。`fs.listDir` 指向节点时要求管理权。`talk.config` 请求敏感字段要附加权限。`channels.pairing.approve` 涉及绑定身份时另验管理权。`node.invoke` 区分命令，仍受后续目标检查。其余六项会话操作见下表。
4. [会话策略](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/session-method-policy.ts#L98-L165)区分排队对象、读写字段、可创建会话、可启动新轮与审批。上游还在[分发前](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/server-methods.ts#L389-L438)重查授权。仅有 `operator.read` 标签不证明无副作用。[users.prefs.set](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/methods/core-descriptors.ts#L455) 和 [mentions.dismiss](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/methods/core-descriptors.ts#L526) 均用该权限。观察器只能复查原请求的脱敏事实。

### 新增判定

| 编号 | 固定行为依据 | 应看到 | 不得发生 | 归属与阶段 |
|---|---|---|---|---|
| P43.U01 | [注册与服务条件](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/methods/core-method-policy.ts#L79-L152)、[作用域决策](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/method-scopes.ts#L278-L317) | 按通道与身份记录基表、实际可见及授权结果。分别在节点或门户缺席、无 workerPlacementDispatchService 时验证 | core 清单不等于已安装插件。隐藏项不得自动获权，带 read 的写操作不可进入观察路径 | M10.1 · G5 适配 |
| P43.U02 | [会话创建](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/shared/session-method-scopes-base.ts#L210-L230)、[实际参数组合](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/server-methods.placement-authorization.test.ts#L7-L76) | 普通创建和设备文件夹分别检验授权。支持的设备或配置派发按规则选址。换目标时重查身份 | 自身会话写权限不得替代设备文件夹写权限。指定执行节点、覆盖工具、完整权限或隐私模式等需另验管理权 | M17.2 · G5 策略 |
| P43.U03 | [批量与单项修改、删除](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/shared/session-method-scopes-base.ts#L231-L266)、[派发与迁移](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/shared/session-method-scopes.ts#L10-L30) | 普通允许字段与限定归档删除分测。sessions.dispatch 依目标判权，sessions.move 在配置目标与网关目标间分测 | 完整权限、沙箱变更和非受限删除不得沿用普通写权限。参数错误的请求必须在执行前失败，不能借回退选址 | M12.3 · G5 远端 |
| P43.U04 | [按主体重放](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/server-methods/session-create-idempotency.ts#L59-L145)、[保留期和容量](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/server-methods/session-create-idempotency.test.ts#L82-L169) | 同主体同参数重排后可核对原创建。按设备或可信主体隔离，同一在途项跨过完成缓存期限仍受保护 | 身份空缺、角色变化、权限收窄及同键异载荷不能复用旧创建。进程内去重不证明重启后仍有回执 | M07.2 · G3 驱动 |
| P43.U05 | [子任务身份与可见性](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/server-methods/sessions-create.child-custody.test.ts#L502-L601) | 分开记录授权创建人、子任务所有者、贡献署名和参与者。需要沙箱时保留创建人证据 | 授权署名不得产生参与权，私有来源不能派生公开任务，要求新建时不得接管已有目标 | M02.4 · G5 适配 |
| P43.U06 | [提交分界](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/server-methods/sessions-create.child-custody.test.ts#L604-L673) | 托管输入提交前撤销调用须阻止启动。已提交且授权已移交给宿主的输入按原实例完成，不能误算成父级新提交 | 旧目标已被替换时不得写到新实例。响应 ok 但 runStarted 为假不能报已启动。新副作用仍须按当前授权判断 | M09.4 · G5 接管 |
| P43.U07 | [浏览器停止条件](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/session-method-policy.ts#L5-L37)、[强制终止](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/server-methods/sessions-force-kill.ts#L16-L55) | 区分浏览器用户、内部 Agent 与合成请求。分别核实 chat.abort、sessions.abort、sessions.processes.stop 和 sessions.forceKill 的目标、权限及回执 | 普通中断不能升级为强杀。读故障和未找到必须分开，均不能据此认定远端资源已释放 | M09.4 · G5 运行端 |
| P43.U08 | [问题与审批作用域](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/method-scopes.ts#L320-L378)、[待答与执行权限](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/methods/core-descriptors.ts#L45-L65) | 会话内允许的提问、答复按问题号归位。执行与插件审批另按审批权限和原调用核实 | 会话写权不能代签执行或插件审批。等待一个决定返回不结算另一请求，撤权后不回放受限内容 | M06.2 · G5 适配 |

### 核心 RPC 逐名反查

按声明的权限原值分组。列示方法名前的数字是该条在[主表](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/methods/core-descriptors.ts#L19-L692)或[补表](https://github.com/openclaw/openclaw/blob/a6984072e3502ea49776e25961ea99bbebf4b13d/src/gateway/methods/core-descriptors.appended.ts#L10-L96)的起始行。每项均按 P43.U01 检查目录来源和实际授权。涉及 P43.U02 至 U08 的操作还须分别通过对应正反例。范围外的产品专属实现仍由宿主维护，其可见性、可调用性与协作副作用逐项保留，不能将界面筛选作为权限判断。

| 声明来源 | 初始权限 | 允许公告 | 行号与方法全名 |
|---|---|---|---|
| 主 | `dynamic` | 是 | 66 `plugins.sessionAction`、81 `talk.config`、138 `environments.list`、142 `fs.listDir`、213 `sessions.create`、216 `sessions.patch`、222 `sessions.delete` |
| 主 | `dynamic` | 是 | 257 `node.invoke`、309 `agent`、323 `channels.pairing.approve`、398 `sessions.dispatch`、443 `sessions.patchMany`、471 `sessions.move`、669 `sessions.github.action` |
| 主 | `node` | 是 | 174 `skills.bins`、251 `node.pluginSurface.refresh`、252 `node.pluginTools.update`、253 `node.skills.update`、255 `node.pending.drain`、258 `node.pending.pull`、259 `node.pending.ack` |
| 主 | `node` | 是 | 260 `node.invoke.progress`、261 `node.invoke.result`、262 `node.event` |
| 主 | `node` | 否 | 254 `node.runnerInventory.update` |
| 主 | `operator.admin` | 是 | 25 `channels.start`、26 `channels.stop`、27 `channels.logout`、40 `config.set`、41 `config.apply`、42 `config.patch`、45 `exec.approvals.get` |
| 主 | `operator.admin` | 是 | 46 `exec.approvals.set`、47 `exec.approvals.node.get`、48 `exec.approvals.node.set`、67 `openclaw.chat`、68 `openclaw.chat.history`、69 `openclaw.changes.list`、71 `openclaw.setup.detect` |
| 主 | `operator.admin` | 是 | 72 `openclaw.setup.activate`、73 `openclaw.setup.activate.start`、74 `openclaw.setup.auth.start`、75 `openclaw.setup.prepare.start`、76 `wizard.start`、77 `wizard.next`、78 `wizard.cancel` |
| 主 | `operator.admin` | 是 | 79 `wizard.status`、99 `models.authLogout`、120 `users.linkEmail`、123 `users.setRole`、127 `users.linkAuthProfile`、136 `taskSuggestions.accept`、144 `worktrees.remove` |
| 主 | `operator.admin` | 是 | 145 `worktrees.restore`、146 `worktrees.gc`、148 `agents.create`、149 `agents.update`、150 `agents.delete`、153 `agents.files.set`、157 `sessions.files.set` |
| 主 | `operator.admin` | 是 | 158 `sessions.files.reveal`、175 `skills.upload.begin`、176 `skills.upload.chunk`、177 `skills.upload.commit`、178 `skills.install`、179 `skills.update`、181 `skills.curator.pin` |
| 主 | `operator.admin` | 是 | 182 `skills.curator.unpin`、183 `skills.curator.restore`、187 `skills.proposals.historyScan`、188 `skills.proposals.create`、189 `skills.proposals.update`、190 `skills.proposals.revise`、191 `skills.proposals.requestRevision` |
| 主 | `operator.admin` | 是 | 192 `skills.proposals.apply`、193 `skills.proposals.reject`、194 `skills.proposals.quarantine`、195 `update.status`、196 `update.run`、199 `secrets.reload`、200 `secrets.resolve` |
| 主 | `operator.admin` | 是 | 210 `sessions.branches.switch`、211 `sessions.rewind`、219 `sessions.pluginPatch`、220 `sessions.cleanup`、221 `sessions.reset`、223 `sessions.compact`、231 `set-heartbeats` |
| 主 | `operator.admin` | 是 | 282 `cron.scratch.get`、283 `cron.scratch.set`、284 `cron.add`、285 `cron.update`、286 `cron.remove`、287 `cron.run`、301 `gateway.restart.request` |
| 主 | `operator.admin` | 是 | 303 `system-event`、305 `conversations.send`、306 `conversations.turn`、307 `conversations.turn.cancel`、318 `terminal.open`、319 `terminal.input`、320 `terminal.resize` |
| 主 | `operator.admin` | 是 | 321 `terminal.close`、344 `attach.grant`、345 `attach.revoke`、358 `terminal.attach`、359 `terminal.list`、367 `plugins.install`、368 `plugins.setEnabled` |
| 主 | `operator.admin` | 是 | 369 `plugins.uninstall`、370 `plugins.refresh`、373 `gateway.suspend.prepare`、375 `gateway.suspend.resume`、387 `openclaw.setup.verify`、388 `environments.create`、389 `environments.destroy` |
| 主 | `operator.admin` | 是 | 392 `terminal.upload`、406 `models.probe`、407 `migrations.memory.plan`、408 `migrations.memory.apply`、412 `conversations.list`、440 `skills.proposals.evaluate`、444 `update.hold` |
| 主 | `operator.admin` | 是 | 445 `sessions.catalog.startTerminal`、446 `worker.desktop.observe`、448 `projects.register`、449 `projects.remove`、450 `worker.desktop.launch`、451 `secrets.store.list`、452 `secrets.store.set` |
| 主 | `operator.admin` | 是 | 453 `secrets.store.delete`、464 `desktop.observe`、465 `desktop.launch`、476 `tools.github.configure`、477 `tools.github.authorize.start`、478 `tools.github.authorize.poll`、479 `tools.github.authorize.cancel` |
| 主 | `operator.admin` | 是 | 529 `models.authOrderSet`、532 `plugins.controlUi.reload`、540 `plugins.controlUi.status`、541 `update.runs.get`、542 `update.runs.list`、543 `gateway.suspend.handoff`、546 `update.report` |
| 主 | `operator.admin` | 是 | 551 `environments.prepare`、552 `models.authRefresh`、553 `models.authLogin`、554 `models.authSetApiKey`、555 `sessions.storage.status`、556 `sessions.storage.run`、557 `plugins.reload` |
| 主 | `operator.admin` | 是 | 563 `diagnostics.cpuProfile`、567 `plugins.credentials.inspect`、569 `diagnostics.heapProfile`、570 `desktop.release`、571 `mcp.authLogin`、572 `mcp.authLogout`、574 `environments.session.create` |
| 主 | `operator.admin` | 是 | 575 `environments.session.destroy`、576 `environments.session.exec`、587 `webSearch.test`、589 `users.linkChannelIdentity`、590 `users.unlinkChannelIdentity`、591 `users.listChannelIdentities`、600 `users.merge` |
| 主 | `operator.admin` | 是 | 601 `gateway.stop.request`、602 `diagnostics.heapSnapshot`、605 `backup.recordOutcome`、626 `templates.drafts.create`、627 `templates.drafts.read`、628 `templates.drafts.save`、629 `templates.drafts.review` |
| 主 | `operator.admin` | 是 | 630 `templates.drafts.signIn`、631 `templates.drafts.publish`、639 `templates.add.apply`、640 `worktrees.recoverFile`、641 `worktrees.recoverRemoval`、642 `worktrees.retireSnapshot`、647 `memory.search.owner` |
| 主 | `operator.admin` | 是 | 648 `secrets.store.import`、649 `secrets.store.allowedHosts`、653 `debugProxy.capture`、654 `openclaw.setup.auto`、655 `environments.adoptSuggestedProfile`、668 `openclaw.setup.runtime.start`、672 `agents.avatar.generate` |
| 主 | `operator.admin` | 是 | 673 `exec.approvals.native.commit`、675 `update.recovery.cleanup`、677 `cron.bind` |
| 补 | `operator.admin` | 是 | 12 `openclawId.people`、13 `openclawId.authority`、30 `openclawId.formerPeople`、31 `openclawId.reset`、33 `toolUsage.status`、34 `toolUsage.import`、35 `toolUsage.reset` |
| 补 | `operator.admin` | 是 | 38 `openclaw.setup.options`、50 `projects.rename`、54 `models.authProfileRename`、61 `templates.add.status`、67 `sessions.trajectoryArchive.status`、68 `sessions.trajectoryArchive.ack`、69 `openclaw.setup.welcome` |
| 补 | `operator.admin` | 是 | 71 `templates.scripts.list`、72 `templates.scripts.review`、73 `templates.scripts.enable`、76 `users.create`、93 `usage.account`、94 `sessions.forceKill`、95 `sandbox.recreate` |
| 主 | `operator.admin` | 否 | 244 `device.pair.setupCode`、245 `device.pair.setupStatus`、246 `device.pair.code`、352 `config.openFile`、353 `connect`、354 `chat.inject`、355 `nativeHook.invoke` |
| 主 | `operator.admin` | 否 | 356 `web.login.start`、357 `web.login.wait`、493 `factory.githubPublication.redeem`、670 `update.handoffSentinel` |
| 主 | `operator.approvals` | 是 | 49 `exec.approval.get`、50 `exec.approval.list`、51 `exec.approval.request`、52 `exec.approval.waitDecision`、53 `exec.approval.resolve`、54 `exec.approval.grants.list`、55 `exec.approval.grants.revoke` |
| 主 | `operator.approvals` | 是 | 61 `plugin.approval.list`、62 `plugin.approval.request`、63 `plugin.approval.waitDecision`、64 `plugin.approval.resolve`、70 `openclaw.approval.list`、113 `board.widget.grant`、395 `approval.get` |
| 主 | `operator.approvals` | 是 | 396 `approval.resolve`、410 `approval.history` |
| 补 | `operator.cron` | 是 | 77 `cron.listSuspended`、78 `cron.reauthorize` |
| 主 | `operator.pairing` | 是 | 233 `node.pair.list`、234 `node.pair.approve`、235 `node.pair.reject`、236 `node.pair.remove`、237 `device.pair.list`、238 `device.pair.approve`、239 `device.pair.reject` |
| 主 | `operator.pairing` | 是 | 240 `device.pair.remove`、241 `device.pair.rename`、242 `device.token.rotate`、243 `device.token.revoke`、247 `node.rename`、248 `node.update`、322 `channels.pairing.list` |
| 主 | `operator.pairing` | 是 | 324 `channels.pairing.dismiss` |
| 主 | `operator.questions` | 是 | 56 `question.request`、57 `question.waitAnswer`、58 `question.resolve`、59 `question.get`、60 `question.list` |
| 主 | `operator.read` | 是 | 20 `health`、21 `diagnostics.stability`、22 `doctor.memory.status`、23 `logs.tail`、24 `channels.status`、28 `status`、29 `usage.status` |
| 主 | `operator.read` | 是 | 30 `usage.cost`、31 `tts.status`、32 `tts.providers`、33 `tts.personas`、39 `config.get`、43 `config.schema`、44 `config.schema.lookup` |
| 主 | `operator.read` | 是 | 65 `plugins.uiDescriptors`、80 `talk.catalog`、96 `commands.list`、97 `models.list`、98 `models.authStatus`、100 `tools.catalog`、101 `tools.effective` |
| 主 | `operator.read` | 是 | 103 `mcp.app.view`、104 `mcp.app.listTools`、105 `mcp.app.listResources`、106 `mcp.app.listResourceTemplates`、107 `mcp.app.readResource`、110 `board.get`、114 `board.widget.appView` |
| 主 | `operator.read` | 是 | 116 `audit.list`、117 `audit.activity.list`、118 `users.list`、119 `users.self`、121 `users.setDisplayName`、122 `users.setAvatar`、124 `users.listAuthLinks` |
| 主 | `operator.read` | 是 | 125 `users.listModelAccounts`、134 `taskSuggestions.list`、139 `environments.status`、147 `agents.list`、151 `agents.files.list`、152 `agents.files.get`、154 `sessions.files.list` |
| 主 | `operator.read` | 是 | 155 `sessions.files.get`、156 `sessions.files.download`、159 `artifacts.list`、160 `artifacts.get`、161 `artifacts.download`、162 `skills.status`、163 `skills.library.list` |
| 主 | `operator.read` | 是 | 164 `skills.library.read`、170 `skills.search`、171 `skills.detail`、172 `skills.securityVerdicts`、173 `skills.skillCard`、180 `skills.curator.status`、184 `skills.proposals.list` |
| 主 | `operator.read` | 是 | 185 `skills.proposals.inspect`、186 `skills.proposals.historyStatus`、197 `voicewake.get`、201 `voicewake.routing.get`、202 `sessions.list`、203 `sessions.subscribe`、204 `sessions.messages.subscribe` |
| 主 | `operator.read` | 是 | 205 `sessions.messages.unsubscribe`、206 `sessions.viewers.set`、207 `sessions.preview`、208 `sessions.describe`、209 `sessions.branches.list`、224 `sessions.groups.list`、230 `last-heartbeat` |
| 主 | `operator.read` | 是 | 249 `node.list`、250 `node.describe`、263 `cron.get`、264 `cron.list`、275 `cron.status`、288 `cron.runs`、289 `gateway.identity.get` |
| 主 | `operator.read` | 是 | 290 `gateway.restart.preflight`、310 `agent.identity.get`、312 `chat.history`、313 `chat.startup`、314 `chat.metadata`、315 `chat.message.get`、350 `push.web.preferences.get` |
| 主 | `operator.read` | 是 | 360 `controlUi.githubPreview`、361 `system.info`、362 `agents.workspace.list`、363 `agents.workspace.get`、365 `plugins.list`、366 `plugins.search`、371 `controlUi.sessionPullRequests.subscribe` |
| 主 | `operator.read` | 是 | 372 `controlUi.sessionPreview`、374 `gateway.suspend.status`、386 `sessions.diff`、390 `sessions.catalog.list`、391 `sessions.catalog.read`、397 `sessions.search`、411 `plugin.surface.refresh` |
| 主 | `operator.read` | 是 | 413 `session.discussion.info`、415 `board.prompt.authorize`、416 `board.data.read`、418 `sessions.observer.visibility`、420 `session.members.list`、424 `session.suggestions.list`、427 `session.reactions.list` |
| 主 | `operator.read` | 是 | 429 `sessions.companion.ask`、430 `sessions.companion.state`、438 `memory.search`、439 `skills.proposals.events.list`、441 `hooks.status`、442 `audit.run.inspect`、447 `projects.list` |
| 主 | `operator.read` | 是 | 454 `users.prefs.get`、455 `users.prefs.set`、466 `device.scopes.requestUpgrade`、467 `device.scopes.waitUpgrade`、468 `portal.list`、473 `progressCard.get`、475 `tools.github.status` |
| 主 | `operator.read` | 是 | 500 `diagnostics.lanes`、501 `session.members.listEvidence`、502 `plugins.inspect`、503 `users.github.status`、504 `users.github.authorize.start`、505 `users.github.authorize.poll`、506 `users.github.authorize.cancel` |
| 主 | `operator.read` | 是 | 513 `users.github.disconnect`、514 `sessions.github.options`、515 `sessions.github.status`、524 `users.mentionable`、525 `mentions.list`、526 `mentions.dismiss`、527 `transcripts.list` |
| 主 | `operator.read` | 是 | 528 `transcripts.get`、530 `canvas.document.view`、531 `plugins.controlUi.list`、539 `plugins.controlUi.report`、544 `transcripts.export`、545 `transcripts.status`、548 `plugins.catalog.browse` |
| 主 | `operator.read` | 是 | 549 `plugins.catalog.categories`、550 `plugins.catalog.get`、558 `canvas.document.preview`、559 `computer.status`、562 `controlUi.sessionPullRequests.checks`、568 `plugins.skills.read`、573 `environments.session.status` |
| 主 | `operator.read` | 是 | 577 `sessions.setInvolvement`、579 `controlUi.linkPreview`、580 `themes.list`、581 `themes.get`、584 `controlUi.githubDetail`、586 `webSearch.status`、592 `users.personalFile.get` |
| 主 | `operator.read` | 是 | 593 `users.personalFile.set`、597 `cron.history`、599 `presence.query`、604 `backup.status`、606 `storage.locations.list`、607 `storage.locations.probe`、614 `mcp.app.modelContext` |
| 主 | `operator.read` | 是 | 617 `mcp.app.subscribeResource`、618 `mcp.app.unsubscribeResource`、619 `mcp.app.openFile`、620 `memory.get`、621 `memory.status`、622 `sessions.files.assets`、623 `templates.catalog.search` |
| 主 | `operator.read` | 是 | 624 `templates.catalog.detail`、625 `templates.catalog.preview`、638 `templates.add.plan`、643 `sessions.processes.list`、645 `catalog.browse`、646 `catalog.searchKeywords`、650 `users.background.get` |
| 主 | `operator.read` | 是 | 662 `ui.command.result`、663 `mcp.events.list`、664 `projects.checkoutOptions`、671 `skills.files.get`、676 `diagnostics.capabilities`、679 `sessions.github.readiness`、686 `sessions.files.preview` |
| 主 | `operator.read` | 是 | 687 `sessions.files.preview.release`、690 `sessions.catalog.resolve` |
| 补 | `operator.read` | 是 | 11 `openclawId.status`、14 `openclawId.account`、39 `sessions.files.stat`、40 `skills.categories`、49 `cron.acknowledgeFailure`、62 `mcp.authStatus`、65 `systems.history` |
| 补 | `operator.read` | 是 | 75 `plugins.recipes`、85 `users.github.publishingPreference`、92 `health.ping` |
| 主 | `operator.read` | 否 | 325 `assistant.media.get`、326 `sessions.get`、327 `sessions.resolve`、328 `sessions.usage`、329 `sessions.usage.timeseries`、330 `sessions.usage.logs` |
| 主 | `operator.sessions.read` | 是 | 302 `system-presence`、598 `presence.activity`、688 `users.channelIdentity` |
| 补 | `operator.sessions.read` | 是 | 15 `openclawId.membership`、22 `openclawId.enrollment.pending`、23 `openclawId.enrollment.approve`、51 `sessions.catalog.route`、53 `chat.pendingInputs.own` |
| 主 | `operator.sessions.read` | 否 | 666 `tools.github.read`、667 `tools.github.search` |
| 主 | `operator.sessions.write` | 是 | 486 `sessions.github.publish` |
| 主 | `operator.talk` | 是 | 82 `talk.client.create`、83 `talk.client.transcript`、84 `talk.client.close`、85 `talk.client.toolCall`、86 `talk.client.steer`、87 `talk.session.create`、88 `talk.session.appendAudio` |
| 主 | `operator.talk` | 是 | 89 `talk.session.cancelOutput`、90 `talk.session.acknowledgeMark`、91 `talk.session.submitToolResult`、92 `talk.session.steer`、93 `talk.session.close`、94 `talk.speak`、95 `talk.mode` |
| 主 | `operator.talk` | 是 | 564 `talk.voice.get`、565 `talk.voice.set`、566 `talk.voice.complete`、678 `talk.client.say` |
| 补 | `operator.talk` | 是 | 66 `talk.dictation.recovery` |
| 主 | `operator.write` | 是 | 34 `tts.enable`、35 `tts.disable`、36 `tts.convert`、37 `tts.setProvider`、38 `tts.setPersona`、102 `tools.invoke`、108 `mcp.app.callTool` |
| 主 | `operator.write` | 是 | 109 `mcp.app.updateModelContext`、111 `board.update`、112 `board.widget.put`、115 `board.event`、126 `users.selectModelAccount`、128 `users.unlinkAuthProfile`、129 `users.authConnect.start` |
| 主 | `operator.write` | 是 | 130 `users.authConnect.answer`、131 `users.authConnect.status`、132 `users.authConnect.cancel`、133 `users.authConnect.catalog`、135 `taskSuggestions.create`、137 `taskSuggestions.dismiss`、140 `worktrees.list` |
| 主 | `operator.write` | 是 | 141 `worktrees.branches`、143 `worktrees.create`、165 `skills.library.save`、166 `skills.library.mutate`、167 `skills.library.activate`、168 `skills.library.import`、169 `skills.library.upload` |
| 主 | `operator.write` | 是 | 198 `voicewake.set`、212 `sessions.fork`、214 `sessions.send`、215 `sessions.abort`、217 `sessions.goal.update`、218 `sessions.goal.clear`、225 `sessions.groups.defaults` |
| 主 | `operator.write` | 是 | 226 `sessions.groups.put`、227 `sessions.groups.rename`、228 `sessions.groups.update`、229 `sessions.groups.delete`、232 `wake`、256 `node.pending.enqueue`、304 `message.action` |
| 主 | `operator.write` | 是 | 308 `send`、311 `agent.wait`、316 `chat.abort`、317 `chat.send`、351 `push.web.preferences.set`、364 `tts.speak`、376 `chat.toolTitles` |
| 主 | `operator.write` | 是 | 393 `sessions.catalog.continue`、394 `sessions.catalog.archive`、399 `sessions.reclaim`、409 `ui.command`、414 `session.discussion.open`、417 `board.action`、419 `session.visibility.set` |
| 主 | `operator.write` | 是 | 421 `session.members.add`、422 `session.members.remove`、423 `session.suggestions.add`、425 `session.suggestions.resolve`、426 `session.reactions.set`、428 `session.typing`、431 `sessions.companion.reset` |
| 主 | `operator.write` | 是 | 456 `projects.add`、457 `projects.searchRemote`、469 `portal.open`、470 `portal.close`、472 `sessions.assignOwner`、474 `progressCard.put`、516 `sessions.github.confirm` |
| 主 | `operator.write` | 是 | 523 `sessions.title.prepare`、547 `session.publicShare.set`、560 `computer.invoke`、561 `sessions.activitySummary.ensure`、578 `transcripts.summarize`、582 `themes.set`、583 `themes.import` |
| 主 | `operator.write` | 是 | 585 `progressCard.refresh`、588 `sessions.providerReview.continue`、594 `portal.session.list`、595 `portal.session.open`、596 `portal.session.close`、603 `sessions.catalog.import`、608 `mcp.app.onboard` |
| 主 | `operator.write` | 是 | 609 `mcp.app.discover`、610 `mcp.app.launch`、611 `mcp.app.settings`、612 `mcp.app.mention`、613 `mcp.app.formResource`、615 `mcp.app.removeModelContext`、616 `mcp.app.writeResource` |
| 主 | `operator.write` | 是 | 644 `sessions.processes.stop`、651 `users.background.upload`、652 `users.background.remove`、665 `chat.predict`、674 `chat.pendingInputs.dismiss`、689 `sessions.groups.create` |
| 补 | `operator.write` | 是 | 32 `chat.steerNow`、36 `sessions.steerTarget`、37 `sessions.steerActive`、41 `projects.moveSessionOptions`、48 `projects.moveSession`、52 `session.members.setAccess`、63 `worktrees.sessionOwners` |
| 补 | `operator.write` | 是 | 64 `chat.videoUpload`、70 `openclaw.setup.welcome.start`、74 `session.members.revokeToolGrant` |
| 主 | `operator.write` | 否 | 331 `poll`、332 `sessions.steer`、343 `push.test`、346 `push.web.vapidPublicKey`、347 `push.web.subscribe`、348 `push.web.unsubscribe`、349 `push.web.test` |

## 复核与剩余边界

KanDev 先取五包的名称并集，再补普通协调者、项目两角色和外部专有入口。复查时排除测试文件与说明注释里的占位名称，交叉核对原生注册函数、动态过滤和后端实际动作授权。OpenClaw 取两个数组中的全部元组行，比较同名项、权限、公告位、子系统条件和会话动作限制。表中仅列起始行及方法名所在组，完整条件以该行定义和分发链为准。

若运行时新增插件或设备，按启动时的有效目录和授权代次重查。出现新名、别名冲突、参数扩大权限、调用目标改变或回执含义变化时，分别绑定新增断言并保留旧版本。本页没有证明所有外围模块、托管权限、实际故障与恢复效果。
