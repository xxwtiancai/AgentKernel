# U03 · Coder API 的声明与处理器反查

[核查总账](README.md) · [P10 权限与部署](hosted.md) · [519 项操作索引](coder-api.tsv) · [模块交付](delivery.md)

取证日为 2026-12-30。固定 [Coder e0ec4866](https://github.com/coder/coder/tree/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf)。[Swagger](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/apidoc/swagger.json) 中 390 个路径、519 个方法与路径组合和 519 个 operationId，各自匹配 93 个 Go 文件内相同 ID、相同方法和路径的注解及紧邻的处理器声明。就这批声明而言，两个方向的差集均为空。下文另有一个已定位的未列入 Swagger 的实际入口。**不能将 519 当作服务器路由总数。**

## 读表与复核

- 主键为提交、HTTP 方法与原始路径模板。保留实验路径、弃用标记和原始 operationId，不折叠同名路由或自动将旧路径改指新版。最后一列为仓库相对路径，行号从 `@ID` 到 Go 函数声明。与 [原表](hosted.md) 对照时，展开操作列表中每个逗号分隔的方法。
- 「原表」178 项逐项保留原来的 P10.U 映射。「增核」341 项列出面向协作包的主要责任或宿主边界。用途按注解、所属处理器和管理对象归组。角色、访问策略、参数、副作用与获准资源仍须由具体调用证明。用途分组不自动授予接管能力。
- `security` 只抄录方案名称。479 项标 CoderSessionToken，5 项标 Authorization，AIGatewayKey、CoderProvisionerKey 各 1 项，33 项未声明。未声明不能推断为匿名可用。9 项明确标为弃用，另核[仍有响应的兼容入口](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/deprecated.go#L12-L88)。列示响应码取自规范，不能排除实现的其他失败分支。
- 这是 G0 的静态目录。与现有 U、M 的差异作为具名子断言强制保留，沿用其阶段及 G7、G8 复核要求。新增条目细分的是已有工作区生命周期、通知、附件、授权、协议兼容和上下文责任，未给每条 API 重计一个产品功能。若有独立行为超出原责任，则另编新 ID。各组的正反例都需逐个适用操作核实。

## 增核入口怎样验收

| 主项与主体 | 允许的观察及动作 | 失败或越界反例 |
|---|---|---|
| M04.3、M16.4、M16.5 · 收件人与设备 | 分开列举、订阅、单条已读、全部已读、通知偏好、推送订阅及各设备视图。以接收端记录核对漏项 | 订阅中断后补查，不能靠推送缺失判定无任务。观察者不代用户确认，不将静默视为释放 |
| M08.2、M08.3、M18.3 · 部署管理员与组织 | 逐层识别授权档、有效期、工作区配额、根池和子池，区分单副本和全局使用量 | 配置变化不释放在途占用，不把工作区配额替代 Chat 限额，不重复累计部署级指标 |
| M09.2、M09.4、M09.5、M11.1 · 工作区所有者与执行节点 | 登记实际工作区、容器、构建和领取者。创建、延长、休眠、取消与重建各查生效证据 | 不以旧实例、过期预期状态或已提交取消释放使用中的资源。不得连带销毁借用对象 |
| M10.1、M20.5 · 客户端与版本 | 同版本发现特性，分开核验旧入口仍可用、空结果、转交和版本拒绝 | 不把占位空数组当作新版无能力。旧授权和新功能不自动兼容 |
| M11.5、M17.4 · 文件与凭据持有者 | 文件按对象、版本、目的与时效授权，凭据由宿主留存。只回传获准的引用或状态 | 令牌过期、授权撤销或对象变更均不可用。禁止向其他团队传原件、令牌或私有路径 |
| M12.1、M12.2、M12.4、M16.2 · 模板、配置器、代理与终端 | 按部署与节点核初始脚本、模板版本、连接、转发、预览、端口与终端重连。核准后才可创建实例 | 仅读模板不会启动作业。代理身份、用户身份和工作区进程身份不可混用。已有连接不证明能执行新命令 |
| M13.3、M16.3 · 调度与个人偏好 | 区分默认与覆盖、时区、下一次生效时间、实际执行和展示偏好 | 不用用户界面预览触发自动化，不把[用户静默时段](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/enterprise/coderd/users.go#L76-L112)当成通知静音 |
| M17.1、M17.2 · 用户、成员、应用与授权者 | 核对组织、组、角色、对象 ACL、登录、外部授权和当前权限。撤权与重新同步分测 | 缺少权限时保留明确拒绝。旧授权、共享工作区和管理身份都不能代替当前可执行权限 |
| M18.2、M20.4 · 运维与产品边界 | 核实审计、连接记录、诊断可见范围、主题和商业流程对体验的影响。沿用宿主认证、运维和商业服务 | 不自动发起试用、购买、推送、诊断采集或模拟审计。不将实验事件当真实业务效果 |

## 会改变判分的入口

1. **P10.U24，工作区刷新。** [路由注册](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/coderd.go#L1915-L1935)和[Agent SDK](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/codersdk/agentsdk/agentsdk.go#L1077-L1091)另有 `POST /api/v2/workspaceagents/me/experimental/chat-context/refresh`，不在 519 项内。与面向单一会话的用户操作分测。[处理器](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/workspaceagents.go#L2815-L2869)按工作区 Agent 身份，只更新属于工作区所有者、有待刷新标记且仍活跃的关联聊天。服务未启用或部分刷新失败也可能返回 200。核实际变更数与各会话新版本，另验未关联项不动、重复刷新无变更。[上游测试](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/x/chatd/context_integration_test.go#L662-L718)仅作静态证据。
2. **P10.U14 与 F06，取消构建。** [取消路径](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/workspacebuilds.go#L859-L963)在事务内检查权限、锁定作业并核对 `expect_status`。排队中尚未被领取的作业可当场结束。已被领取时另等执行者回报。若请求期望 pending，实际已 running，[返回 412](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/workspacebuilds_test.go#L730-L740)，不能自动去掉前置条件重试。主任务停止不等于构建已结束。
3. **P10.U17 与 F09，通知丢失。** [收件箱路由](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/coderd.go#L2184-L2192)分开 watch 和标记操作。[推送通道](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/inboxnotifications.go#L161-L218)按用户与过滤条件筛选，十项通道满时有未送分支。保留正常接收与消费者滞后两种路径，重连后按权威记录补齐。[批量已读](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/inboxnotifications.go#L467-L504)要求更新权限，不得作为只读观测。
4. **P10.U13 与 F14，终端重连。** [路由](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/coderd.go#L1936-L1962)注明 PTY 在独立应用服务。其 [GET 处理器](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/workspaceapps/proxy.go#L1156-L1277)会建立终端且可传入命令。复核指定终端身份、重连号、容器与执行授权。不能把 GET 当作安全目录探针，也不能把握手成功当命令成功。
5. **P10.U07、U19 与 F11，附件撤权。** [签名下载](https://github.com/coder/coder/blob/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf/coderd/exp_chats.go#L7545-L7591)的规范未声明 security。实现仍复查令牌、文件号、当前用户状态和数据库权限。分别验证授权有效、签发后撤权、失效与错误目标，不以 404 反推文件不存在。
