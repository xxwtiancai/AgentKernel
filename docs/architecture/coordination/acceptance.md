# 如何判断这个包值得引入

[v2 冻结审查](coverage/README.md) · [交付计划](../../roadmap/prd-agentkernel-v2.md) · [验收规则](../../roadmap/test-spec-agentkernel-v2.md)

[架构首页](README.md) · [决策语义](semantics.md) · [复用对照](reuse.md)

这里是验收设计，测试范围以代码和具体提交的 Actions 记录为准。公开包覆盖[内存团队](../../../tests/sdk/coordination-team.test.mjs)、[宿主事件](../../../tests/sdk/coordination-plan.test.mjs)和[投递竞争](../../../tests/sdk/coordination-routing.test.mjs)。宿主侧另有 [SQLite](../../../examples/sqlite/host.test.mjs)、[Paseo](../../../integrations/paseo/recovery.test.mts)和 [Pi](../../../adapters/pi/extension.test.mjs) 检查。所有比较都使用相同的应用需求、提供方权限、初始队列、外部证据和故障注入时点。先用合成事件检验决策，再在隔离 CI 用真实客户端或插件验证接入。两种结论分开记录。

## 一条从委派到交接的样例

宿主已经有协调者 A、接任者 B 和审查者 W。域内只有一个执行名额。启动前两项任务都已登记，宿主授权两个工作项但一次只能执行一个。下表只列与该步相关的动作。所有事件都带唯一编号，重复投递使用相同编号。

| 顺序 | 可信输入 | 必须观察到 | 不得发生 |
| --- | --- | --- | --- |
| 1 | A 向 W 提交 T1、T2 | T1 先取得 G1，尝试为 E1，T2 等待 | G1 同时分配给 T2 |
| 2 | W 交还轮次，park(E1,G1) 同批创建问题 Q1 | T1 等待。Q1 明确发给当前负责人（followOwner），由 A 接收，后续调度可放行 T2 | 让父任务一直持有 G1 |
| 3 | T2 在 G2 上交回 R2，随后 release(G2) | T2 成功，R2 可按 T2 查询，Q1 仍未回答 | 把 R2 当作 Q1 答复 |
| 4 | 用户发送无关输入，T1 的协调者从 A 授权交给 B | T1 的接收者和未决问题转给 B，原尝试 E1 仍有效 | 改写 T2 归属，或允许旧控制指令生效 |
| 5 | B 合法回答 Q1，原答复重放一次 | T1 有资格恢复，E1 取得新 G3，动作中带原答复 ID | 重复唤醒或把 G1 的旧释放扣到 G3 |
| 6 | W 交回 R1 并释放 G3，宿主在保存后、通知前退出 | R1 已可查，给 B 的通知只存在一份有效意图 | 把已保存当成对方已读 |
| 7 | 重启并核对，B 的会话已被用户停止 | R1 仍可查，不发起新轮次。用户恢复后由原策略决定是否通知 | 唤醒 A、自动重跑已完成的 T1 |

对同一序列分别检查每次提交后的任务和尝试、有效 grant 数量、未回答的问题、待执行动作 ID、目标与判定原因。验证器独立记录实际执行器调用，不能只检查内核自报的状态。

## 十六个跨宿主用例

| 编号 | 场景 | 判定条件 | 上游对照 |
| --- | --- | --- | --- |
| 01 | A1、A2、A3、B1 同时就绪，两个名额 | 首轮各组得到一个，重新计算时不再派发已占位项 | [T3 Code](https://github.com/pingdotgg/t3code/blob/35317d5ce5f40b30974d62a0d5d64ed8d7585cca/apps/server/src/orchestration-v2/DelegateLaunches.ts#L644-L733) |
| 02 | 审查有两个必要前置任务 | 两者都成功才派发。进度消息不能释放依赖。失败或取消要让等待者得到原因 | [Orca](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/src/main/runtime/orchestration/db/tasks/task-store.ts#L29-L84) |
| 03 | 单个名额，父任务派生子任务 | 实际让出轮次后孩子能启动，恢复只领一次新许可。循环依赖整体拒绝 | [Xum](https://github.com/coder/xum/blob/07f3daad4adea779d4f2a57cd8beccf6bc5917c3/src/node/services/taskService.ts#L20990-L21160) |
| 04 | 同一接收者收到两个相同文本的问题，倒序回复 | 每个答案只匹配原问题。缺标识时保留未知，不取聊天最后一项 | [Orca 请求关联](https://github.com/stablyai/orca/issues/76712#issuecomment-7986947961) |
| 05 | 追加被拒，队列还有早先人工消息 | 不替换活跃轮次，不吞掉已有消息，不把排队项标为已消费 | [Paseo](https://github.com/getpaseo/paseo/issues/11909#issuecomment-7496506605) |
| 06 | 宿主重试复用原 run，旧失败晚到 | 新旧尝试编号不同。旧失败仅留档，新成功只产生一次有效结果通知 | [T3 Code 重试](https://github.com/pingdotgg/t3code/issues/65341#issuecomment-8058881337) |
| 07 | 未到重试时间时重启两次 | 由宿主提供到期资格。到期前不派发，不使用旧取消状态反复唤醒 | [T3 Code #64627](https://github.com/pingdotgg/t3code/issues/64627) |
| 08 | 交接后旧负责人发出控制，原执行者交回结果 | 拒绝旧控制。有效结果转给当前负责人。交接失败则原归属不变 | [Agentproto](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/src/orchestration/lineage-tools.ts#L76-L147) |
| 09 | 子会话空闲，必要孙任务仍执行 | 祖先不能提前完结，必要后代失败须报告原因 | [Paseo 订阅](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/docs/agent-lifecycle.md#L19-L22) |
| 10 | 发送后连接中断，重启后找不到接收证据 | 保留原动作，不创建第二项工作。只在下游支持可验证的安全重投时复用原键 | [OpenChamber](https://github.com/openchamber/openchamber/blob/39b3bfa64cb8a92a48186c26ebb1e2e6e6b72bd7/packages/web/server/lib/pools/messaging.test.js#L147-L175) |
| 11 | 取消未确认，旧尝试随后报告成功 | 暂停替代执行。保留结果证据，不自动推进被停止的下游 | [Orca 生命周期](https://github.com/stablyai/orca/blob/b53735a69e6e9c4a2b2acf0bd123c786a2a5cdb0/docs/site/content/docs/cli/orchestration.mdx#L215-L227) |
| 12 | 双方互相订阅完成消息 | 纯通知不再触发新的完成回报，真正的提问和错误不被合并丢弃 | [Paseo 防环](https://github.com/getpaseo/paseo/blob/7db8dd804bffcaf3d07511d70b9b5deb793a75b8/docs/agent-lifecycle.md#L19-L22) |
| 13 | 幂等记录过期，查不到旧消息 | 不根据空返回认定从未派发，不自动使用新编号重投 | [KanDev](https://github.com/kdlbs/kandev/blob/ad5269a4908708e4cf6b63c3316eb5a5b3a644c4/docs/public/agent-communication.md#L72-L150) |
| 14 | 两份工作者结果中插入人工审批 | 结果可合并但保留原编号，不能代答用户，也不能越权推进 | [Agentproto 测试](https://github.com/agentproto/ts/blob/084dd9439d9e7d5d3b5c0a0a7d9b7d50e291538b/packages/runtime/src/__tests__/child-message-turns.test.ts#L121-L386) |
| 15 | 结果已保存、通知前崩溃，用户又停止 | 查询有结果，停止有效。正常重启与用户停止两组分别验证 | [Paradev](https://github.com/ParadevAI/Paradev/blob/55e028c492034672d81a0832ed259b1b9a3d8036/packages/chats-runner/src/background/background.ts#L103-L168) |
| 16 | 共享资源最后一个空位被并发竞争 | 只允许一个事务成功，失败者重读。释放旧 grant 不改变新占用 | [Paperclip](https://github.com/paperclipai/paperclip/blob/0d51af8c72101547c2bb604f9a08ffe653de556d/server/src/__tests__/recovery-stale-issue-lock-sweep.test.ts#L160-L448) |

把 08 拆成两个时点。若交接发生在动作认领前，验证旧动作失效且名额不泄漏。认领后交接则先核对原动作，不能再启动一次。另需覆盖负例。错误租户、伪造发送者、过期负责人和相同事件 ID 不同内容都必须拒绝。即使模型能看到历史编号也不能取得额外权限。仅有终端回显时不得断言已读。无持久化内存模式不参与重启成功率比较。

## 复用与集成验证

| 次序 | 对照与变化 | 看什么 |
| --- | --- | --- |
| 1. 小项目 | 原生回调加简短手写实现，现有 Scheduler，createTeam | 从空项目到首次正确结果所需配置、业务外代码、额外服务数。公开入口覆盖 02–04 和等待取消。01、05、06、12 由 plan 配合宿主模拟器注入。 |
| 2. 平台接入 | 原平台加最小补丁，已有工作流或通信库，新内核只读比较 | 以已有权威记录判断误报完成、重复唤醒和未解锁的原因。只读阶段禁止真实发送。 |
| 3. 故障恢复 | 同一持久化宿主，分别在提交前、提交后、对端接收后和回执写入后中断 | 按工作编号逐项比较错误归属、重复外部执行、漏报、未确认数量和恢复等待。 |
| 4. 第二个宿主 | 只替换适配器和原生策略输入 | 核心规则是否原样复用。统计删除与新增的维护代码、待维护的数据表、后台服务和权限改动。 |

每轮保留事件顺序、版本、目标能力、动作、回执及独立观察结果。使用合成正文和临时身份。时间指标报告中位数、P95、最长等待与完整任务数。把模型自身失败、主动停止、证据不足与内核判断错误分别报告。

## 早期试点判断

下列两点只保留 v1 的决策背景。v2 保留三家接入和全量验收。每家另须独立通过 [L2 完整调度接管](../../roadmap/test-spec-agentkernel-v2.md#replacement)，仅替换一个动作只能作为 L1 证据。

**建议继续投入的条件。** 已知可判定的案例不允许错配结果、双重占位、越权唤醒或静默丢件。不可判定的案例要保留可查询状态。不能靠全部拒绝或全部返回未知通过测试。小应用和至少一个已有平台都能复用同一决策函数，在相同功能下删掉自写的状态判断，且无需新增常驻服务。

**停止扩大范围的条件。** 若宿主只需一处小补丁或原有库已经同样可靠且接入更简单，优先复用上游。若只有一个动作值得复用，只发布该动作模块。外部维护者实际保留依赖并完成第二项功能接入后，才有证据说明它具有持续采用价值。
