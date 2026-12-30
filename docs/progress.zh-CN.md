# 开发进度

[v2 开发与验证记录](architecture/coordination/evidence/v2/README.md)跟踪已授权的 G1 至 G8。已通过 [G1 的 Node 入口](api/v2.md)、[G1R 恢复首路径](api/sqlite.md)、G6a 三家首入口和 G2a 的 [Paseo 宿主首路径](../integrations/paseo/managed/review/README.md)，以及 G3 已交付动作的恢复验证。G2 使用 Qwen3 4B Instruct 2507 通过[两版本客户端配对](https://github.com/xxwtiancai/AgentKernel/actions/runs/52838050482)和[主版中断交接](https://github.com/xxwtiancai/AgentKernel/actions/runs/52837665612)。G4 小项目接入和配置从 163 行降到 28 行，耗时和内存增加。三家指定的 [G6b 局部职责](architecture/coordination/evidence/v2/510d2f5/)已用同一份 SDK 通过验收。G5 的临时仓库合并仍待具名审批和阶段复核。[原生 Python](api/python-coordination.md) 与[跨进程消费方](api/line.md)已完成首轮试验。三家完整接管和 G8 仍待验。

[English](progress.md) · [首页](../README.zh-CN.md) · [变更记录](../CHANGELOG.md) · [CI 实时记录](https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml)

**开发预览 · 2026-12-29。** 当前实现可从源码构建。实测报告中的版本号用于识别当时的本地构建，项目尚未发布稳定版。

## 协作功能预览 · 2026-12-29

[Node 协作入口](api/README.zh-CN.md#多-agent-协作)支持在一个进程中运行团队，也允许平台提供状态快照、发件箱和准入策略。原有 Scheduler 入口保持兼容。

[两个宿主首次联合验证](https://github.com/xxwtiancai/AgentKernel/actions/runs/52576852599)在 Node 18 和 24 上测试了安装包。[SQLite 示例](../examples/sqlite/README.md)覆盖竞争、回滚、重放与重启。[Paseo](../integrations/paseo/README.md)使用真实客户端句柄和插件注册接口，守护进程响应由测试脚本提供。[Pi](../adapters/pi/README.md)加载了补丁审查扩展并对本地样本执行命令。尚未验证厂商线上部署、真实模型调用、生产采用或吞吐提升。

## 应用内调度 · 2026-12-29

[Python 和 Node SDK](api/README.zh-CN.md)供同一事件循环里的工具调用共享调度实例，容量由应用设置并可动态调整。不同进程仍使用 CLI 及其宿主压力策略。工具授权由调用方负责。

[托管验证](https://github.com/xxwtiancai/AgentKernel/actions/runs/52546560112)在独立目录安装了 wheel 和 npm 压缩包，执行笔记本，并在 390 及 1152 像素宽度验证交互页面。[两个 OpenSandbox 官方客户端](../examples/opensandbox/README.md)通过模拟的端点发现连接真实 execd 容器，验证命令及退出码 7。尚未发布包管理器正式版本，没有覆盖完整沙箱生命周期，也没有宣称 SDK 获得 CLI 的性能提升。

## 多 Agent 一次接入 · 2026-12-29

[首次双客户端回放](https://github.com/xxwtiancai/AgentKernel/actions/runs/52450368486)发现，macOS 登录 Bash 重新排序 PATH 后会绕过 Make 入口。Gemini 的自动模型选择还额外消耗了回放事件。随后在已启动 Agent 的 Bash 子进程中恢复路径顺序，并在 Gemini 测试中指定模型。[两组真实 CLI 均通过复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52450696000)，使用本地模型回放，共享一个执行槽。[接入指南](guides/agents.zh-CN.md#一次接入多个-agent)列明了实测客户端和仅验证过命令发现的客户端。

## 通用本地调度 · 2026-12-29

[命令行 Agent 和单条命令](guides/agents.zh-CN.md#私有队列)可以共享同一条本地队列，私有安装不改启动配置。[集成测试](../tests/integration/test_auto_local.py)覆盖旧 Shell、配置文件异常或丢失、嵌套命令、优先级、跨入口竞争和卸载。后台模式只尝试降低已放行命令的调度优先级。[托管对照实验](benchmarks/scheduler-comparison.zh-CN.md)包含默认和后台两种模式、直接执行、Hostslot 和原版 Ripsaw。命令级实测不能证明所有 IDE 都能自动接入。

## 默认调度 · 2026-12-29

[旧版失败记录](https://github.com/xxwtiancai/AgentKernel/actions/runs/52430462434)显示，同一会话的第二条命令会抢在另一个会话的第一条命令前启动。现在的[安装后集成测试](../tests/integration/test_auto.py)让 Codex 和 Claude Code 使用相同的原始 ID，逐个放行真实进程，检查四轮竞争中的启动次数差。还覆盖旧版升级、卸载凭据损坏和保留原配置。[压力恢复测试](../packages/cli/internal/autorun/admit_test.go)用可控读数验证放行前收紧上限、退回空位和恢复并发。

[第一轮](https://github.com/xxwtiancai/AgentKernel/actions/runs/52430980399)的策略允许根据历史负载缩到单槽，macOS 总耗时翻倍。那轮没有单条调度原因记录。[改为双槽、每条命令一个工作线程](https://github.com/xxwtiancai/AgentKernel/actions/runs/52431699703)后，Linux 构建仍比旧版慢 8.63%。之后测试了[放宽并发](https://github.com/xxwtiancai/AgentKernel/actions/runs/52432421529)，再[加入增量构建混跑](https://github.com/xxwtiancai/AgentKernel/actions/runs/52433019933)。[首轮 18 组对照](https://github.com/xxwtiancai/AgentKernel/actions/runs/52433881453)中，Linux 热缓存构建和并发测试比旧版耗时分别缩短 11.89% 和 16.29%，但混跑慢了 9.57%。[第二轮对照](https://github.com/xxwtiancai/AgentKernel/actions/runs/52434705436)提高了有余量时 Go 编译的并行度。

[完整实测与取舍](benchmarks/auto-performance.zh-CN.md) · [默认调度规则](guides/agents.zh-CN.md#管理队列)

## 本地构建排队 · 2026-12-27

默认自动模式原先让所有等待者每隔 25 毫秒同时抢空位，后来者可能趁早到的任务休眠时先启动。[旧版的两个失败用例](https://github.com/xxwtiancai/AgentKernel/actions/runs/52127580709)复现了这个问题。当前开发版只让一个等待者检查所有槽，单槽时由系统阻塞等待，macOS 还会监听文件解锁通知。

本轮目标是把释放槽位到下一个任务进入的 P95 至少减半，缩短 12 个检查任务的总耗时，同时守住并发上限和当前队首的执行机会。[托管复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52129652384)对比了 [3778298](https://github.com/xxwtiancai/AgentKernel/commit/37782982d2eec5d5ba4d40447bfdf544111e04fd) 和 [b63d8b9](https://github.com/xxwtiancai/AgentKernel/commit/b63d8b9a46a16a5081970caba652495bfb536358)，每行在同一台运行器上完成 60 组配对，种子为 619403，时间单位为毫秒。

| 平台与槽数 | 交接 P95 | 12 个检查总耗时中位数 | 后来者先启动 |
| --- | ---: | ---: | ---: |
| Linux x86-64 · 双槽 | 26.514 → 6.459 | 68.447 → 46.543 | 59/60 → 0/60 |
| macOS arm64 · 双槽 | 41.572 → 16.982 | 203.272 → 167.201 | 38/60 → 0/60 |
| Linux x86-64 · 单槽 | 26.189 → 2.818 | 140.809 → 51.218 | 59/60 → 0/60 |
| macOS arm64 · 单槽 | 40.503 → 15.117 | 333.163 → 266.626 | 43/60 → 0/60 |

**这次实测的点估计达标。** 双槽交接 P95 降幅的配对自助法 95% 区间在 Linux 上为 71.18%–77.28%，在 macOS 上为 44.33%–68.61%。后者仍包含低于 50% 的结果。两边批量耗时分别下降 32.00% 和 17.74%。macOS 单条无排队检查没有明确变化。

只用定时检查的版本在[首测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52128087436)和[换种子复测](https://github.com/xxwtiancai/AgentKernel/actions/runs/52128906772)中，macOS 双槽 P95 分别下降 66.25% 和 49.00%。第二次未达标后加入了解锁通知。不同轮次用了不同机器，不能据此单独计算通知机制的贡献。[复现方法](../benchmarks/README.md#local-agent-handoff)使用实际安装的入口、模拟会话标记和真实的 Make、Git 进程，不代表编辑器或 RC2 共享池的表现。

[回归测试](../tests/integration/test_auto.py)覆盖第二个槽先释放、并行执行和取消等待。系统锁不保证所有等待者严格先到先得。如果观察到队首暂停拖住其他请求，或后续配对复测不达标，再检查本地调度。下文的独立前台延迟问题仍待解决。

## GitHub 托管验证

[首次公开构建](https://github.com/xxwtiancai/AgentKernel/actions/runs/52074181051)对应提交 [`ef541ae`](https://github.com/xxwtiancai/AgentKernel/commit/ef541ae6ae465e244957d66fe7eec098a2734dbb)，**10 项任务全部通过**。GitHub 在 Linux、macOS 上分别使用 Go 1.24.x 和稳定版运行源码测试，并在 Linux amd64、Linux arm64、Apple 芯片 Mac 和 Intel Mac 上解包运行 CLI 和两种后端。产物包含一组 CLI 压缩包和四个原生运行包。CI 产物有保存期限，请按目标提交查找对应的成功构建。

## 已实现并验证

| 范围 | 已实现 | 验证与边界 |
| --- | --- | --- |
| 前台命令 | 请求号、标准流、状态查询、取消和终态回执 | [真实客户端测试](../tests/integration/foreground_test.go)覆盖退出码、超时、断线、重启和嵌套调用。 |
| Codex 和 Claude Code | [一次配置](guides/agents.zh-CN.md)后自动协调构建与测试，按会话轮转并根据资源压力调整并发 | [独立环境验证](../tests/integration/test_auto.py)覆盖配置、竞争、跳过规则、参数和退出码。 |
| 单池调度 | 项目和根会话两级 CPU 计量，有条件地放行第二个任务，授权后允许交互优先 | [调度测试](../packages/cli/pool/_policy/agentkernel_test.go)验证三个持续有任务的根会话在 200 轮中的份额，以及交互与后台任务连续竞争 100 轮时的顺序。 |
| 共享目录 | 跨项目的同名资源互斥和继承式文件锁 | [崩溃恢复测试](../tests/integration/foreground_test.go)验证后端重启后旧写入者仍持锁的情况。主动关闭描述符的工具仍需自身的锁。 |
| 工具适配 | Cargo jobserver 上限和 Playwright worker 数，保留用户原生参数 | [真实工具测试](../benchmarks/tools/README.md)检查新编译产物与实际 worker。只适配可识别的直接调用。 |
| 异常回执 | 按完整请求号核查目标，拒绝互相矛盾的提交回执和无效取消确认 | [提交处理](../packages/cli/internal/backend/submit.go)与[取消处理](../packages/cli/internal/backend/cancel.go)增加了异常帧校验。 |
| 构建分发 | 四平台 CLI 重复构建，每个原生任务分别打包三个程序 | [构建记录](guides/releasing.md)区分本机运行、转译验证和 GitHub 托管任务。实际结果以对应提交的 CI 为准。 |

**默认行为**　未启动后端时，普通托管命令会自动启动原版 Ripsaw。优化池需要在空闲端点显式运行 `ak serve`，默认采样 100 ms，不额外降低后台优先级，交互优先默认关闭。首页示例允许客户端标记交互请求。RC2 性能图使用 200 ms 配置。只有显式接入的命令才共享这份预算。

## 版本演进

| 阶段 | 发现与处理 |
| --- | --- |
| 原版后端 | [首轮实测](benchmarks/evaluation.zh-CN.md)发现宿主机繁忙时双任务被串行执行。30 批按项目分组的任务中有 16 批在最初的探针窗口内尚未进入负载。 |
| RC1 | [优化池](../packages/cli/pool/README.md)复用原有调度循环，加入完整前台观测窗口、调优原版对照和真实工具测试。[首次校准](../benchmarks/results/tools/study-initial-darwin-arm64.jsonl.gz)保留两次 Playwright 提前退出。后续将浏览器的测试搜索目录与临时编译目录分开。 |
| RC2 | 磁盘空间不足时，通知可能先于接收回执到达。[修复后](https://github.com/xxwtiancai/AgentKernel/commit/dc891ccce3a81e4c04639460d123aea373208f0f)排队任务能继续保持连接。[解包记录](../benchmarks/results/runtime-v0.2.0-rc.2-darwin-arm64.json)包含 Pi 与 Qwen Code 命令执行层的本地验证，未调用模型。 |
| 当前源码 | [通信协议整改](https://github.com/xxwtiancai/AgentKernel/commit/f27a48068d15247b7b16bc5551a58070312ae493)补充七个异常回执回归用例。没有把历史实测数字当作这次修改的新增收益。 |

## 已达标、未达标与下一步

- **RC2 已验证**　固定 200 ms 配置下，六种场景共完成 4,230/4,230 条命令。对比调优原版，双任务吞吐提高 7.65%，小会话启动等待 P95 降低 59.28%，按普通根会话分组对照时交互任务返回 P95 降低 51.43%。
- **仍未达标**　独立前台探针在双任务和持续负载下分别变慢 6.18% 和 13.92%，超过 5% 目标。如果原版为交互任务单设项目，返回时间降幅收窄到 24.17%，置信区间跨过零。具名锁相对调优原版的吞吐损失为 9.69%。
- **已放弃**　[额外等待 8 ms](../benchmarks/experiments/README.md) 的实验未通过相对直跑的吞吐门槛，未纳入发布包。
- **证据有限**　Git 与 gofmt、Cargo 与 Chromium 的吞吐对照来自 RC1。前者观察到明确改善，后者没有统计定论。这些 RC1 与 RC2 共享池数据来自同一台繁忙的 Apple 芯片 Mac。
- **仅限回放**　跨工具联合选档和前瞻只在[离线模拟器](replay.md)中运行。实际任务仍使用用户授权的工具上限。
- **下一步验证**　在保留吞吐改善的同时控制独立前台延迟，增加多机器复测和真实编辑器操作测量。当前不提供跨机器调度或通用进程隔离。

[完整数据与置信区间](benchmarks/performance.zh-CN.md) · [复现步骤](../benchmarks/compare.md) · [源码提交映射](provenance.md)

## 如何复核

`make ci` 重建两个后端，运行测试、模糊测试、证据复算和打包验证。`make evidence` 核对[历史记录清单](../benchmarks/results/index.json)并从原始观测重算报告。完成安装后，用 `make perf` 发起新的隔离复测。CI 通过只能说明对应提交通过了这些检查，无法保证其他机器上的性能收益。
