# 开发进度

[English](progress.md) · [首页](../README.zh-CN.md) · [变更记录](../CHANGELOG.md) · [CI 实时记录](https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml)

**开发预览 · 2026-12-27。** 当前实现可从源码构建。实测报告中的版本号用于识别当时的本地构建，项目尚未发布稳定版。

## GitHub 托管验证

[首次公开构建](https://github.com/xxwtiancai/AgentKernel/actions/runs/52074181051)对应提交 [`ef541ae`](https://github.com/xxwtiancai/AgentKernel/commit/ef541ae6ae465e244957d66fe7eec098a2734dbb)，**10 项任务全部通过**。GitHub 在 Linux、macOS 上分别使用 Go 1.24.x 和稳定版运行源码测试，并在 Linux amd64、Linux arm64、Apple 芯片 Mac 和 Intel Mac 上解包运行 CLI 和两种后端。产物包含一组 CLI 压缩包和四个原生运行包。CI 产物有保存期限，请按目标提交查找对应的成功构建。

## 已实现并验证

| 范围 | 已实现 | 验证与边界 |
| --- | --- | --- |
| 前台命令 | 请求号、标准流、状态查询、取消和终态回执 | [真实客户端测试](../integration/foreground_test.go)覆盖退出码、超时、断线、重启和嵌套调用。 |
| Codex 和 Claude Code | [一次配置](agents.zh-CN.md)后自动协调构建与测试，默认两个本地执行槽 | [独立环境验证](../integration/test_auto.py)覆盖配置、竞争、跳过规则、参数和退出码。 |
| 单池调度 | 项目和根会话两级 CPU 计量，有条件地放行第二个任务，授权后允许交互优先 | [调度测试](../pool/_policy/agentkernel_test.go)验证三个持续有任务的根会话在 200 轮中的份额，以及交互与后台任务连续竞争 100 轮时的顺序。 |
| 共享目录 | 跨项目的同名资源互斥和继承式文件锁 | [崩溃恢复测试](../integration/foreground_test.go)验证后端重启后旧写入者仍持锁的情况。主动关闭描述符的工具仍需自身的锁。 |
| 工具适配 | Cargo jobserver 上限和 Playwright worker 数，保留用户原生参数 | [真实工具测试](../bench/tools/README.md)检查新编译产物与实际 worker。只适配可识别的直接调用。 |
| 异常回执 | 按完整请求号核查目标，拒绝互相矛盾的提交回执和无效取消确认 | [提交处理](../internal/backend/submit.go)与[取消处理](../internal/backend/cancel.go)增加了异常帧校验。 |
| 构建分发 | 四平台 CLI 重复构建，每个原生任务分别打包三个程序 | [构建记录](releasing.md)区分本机运行、转译验证和 GitHub 托管任务。实际结果以对应提交的 CI 为准。 |

**默认行为**　未启动后端时，普通托管命令会自动启动原版 Ripsaw。优化池需要在空闲端点显式运行 `ak serve`，默认采样 100 ms，不额外降低后台优先级，交互优先默认关闭。首页示例允许客户端标记交互请求。RC2 性能图使用 200 ms 配置。只有显式接入的命令才共享这份预算。

## 版本演进

| 阶段 | 发现与处理 |
| --- | --- |
| 原版后端 | [首轮实测](evaluation.zh-CN.md)发现宿主机繁忙时双任务被串行执行。30 批按项目分组的任务中有 16 批在最初的探针窗口内尚未进入负载。 |
| RC1 | [优化池](../pool/README.md)复用原有调度循环，加入完整前台观测窗口、调优原版对照和真实工具测试。[首次校准](../bench/results/tools/study-initial-darwin-arm64.jsonl.gz)保留两次 Playwright 提前退出。后续将浏览器的测试搜索目录与临时编译目录分开。 |
| RC2 | 磁盘空间不足时，通知可能先于接收回执到达。[修复后](https://github.com/xxwtiancai/AgentKernel/commit/dc891ccce3a81e4c04639460d123aea373208f0f)排队任务能继续保持连接。[解包记录](../bench/results/runtime-v0.2.0-rc.2-darwin-arm64.json)包含 Pi 与 Qwen Code 命令执行层的本地验证，未调用模型。 |
| 当前源码 | [通信协议整改](https://github.com/xxwtiancai/AgentKernel/commit/f27a48068d15247b7b16bc5551a58070312ae493)补充七个异常回执回归用例。没有把历史实测数字当作这次修改的新增收益。 |

## 已达标、未达标与下一步

- **RC2 已验证**　固定 200 ms 配置下，六种场景共完成 4,230/4,230 条命令。对比调优原版，双任务吞吐提高 7.65%，小会话启动等待 P95 降低 59.28%，按普通根会话分组对照时交互任务返回 P95 降低 51.43%。
- **仍未达标**　独立前台探针在双任务和持续负载下分别变慢 6.18% 和 13.92%，超过 5% 目标。如果原版为交互任务单设项目，返回时间降幅收窄到 24.17%，置信区间跨过零。具名锁相对调优原版的吞吐损失为 9.69%。
- **已放弃**　[额外等待 8 ms](../bench/experiments/README.md) 的实验未通过相对直跑的吞吐门槛，未纳入发布包。
- **证据有限**　Git 与 gofmt、Cargo 与 Chromium 的吞吐对照来自 RC1。前者观察到明确改善，后者没有统计定论。性能数据均来自同一台繁忙的 Apple 芯片 Mac。
- **仅限回放**　跨工具联合选档和前瞻只在[离线模拟器](replay.md)中运行。实际任务仍使用用户授权的工具上限。
- **下一步验证**　在保留吞吐改善的同时控制独立前台延迟，增加多机器复测和真实编辑器操作测量。当前不提供跨机器调度或通用进程隔离。

[完整数据与置信区间](performance.zh-CN.md) · [复现步骤](../bench/compare.md) · [源码提交映射](provenance.md)

## 如何复核

`make ci` 重建两个后端，运行测试、模糊测试、证据复算和打包验证。`make evidence` 核对[历史记录清单](../bench/results/index.json)并从原始观测重算报告。完成安装后，用 `make perf` 发起新的隔离复测。CI 通过只能说明对应提交通过了这些检查，无法保证其他机器上的性能收益。
