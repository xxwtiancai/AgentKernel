# AgentKernel 项目导航 · Project map

[SDK reference](api/README.md) · [中文 API 指南](api/README.zh-CN.md) · [示例](../examples/README.md) · [开发状态](progress.zh-CN.md)

## 设计、调研和计划

| 想了解什么 | 从这里开始 |
|---|---|
| 当前协作内核怎么工作 | [架构](architecture/coordination/README.md) · [事件语义](architecture/coordination/semantics.md) · [宿主接入](architecture/coordination/integration.md) · [用例](architecture/coordination/acceptance.md) |
| 研究过哪些项目 | [调研档案](research/README.md) · [63 个项目逐项对照](research/AgentKernel-Projects.md) |
| v2 准备做什么 | [总体架构图](roadmap/prd-agentkernel-v2.md#v2-architecture) · [实现选型](roadmap/prd-agentkernel-v2.md#origins) · [交付计划](roadmap/prd-agentkernel-v2.md) · [完整调度接管](roadmap/agentkernel-v2-capabilities.md#takeover) · [替换实证要求](roadmap/test-spec-agentkernel-v2.md#replacement) · [G0 冻结核查](architecture/coordination/coverage/README.md) · [功能清单](roadmap/agentkernel-v2-capabilities.md) · [复用清单](roadmap/agentkernel-v2-projects.md) · [验收方案](roadmap/test-spec-agentkernel-v2.md) |
| 如何使用本机 CLI | [多 Agent 连接](guides/agents.zh-CN.md) · [共享队列](guides/usage.zh-CN.md) · [设计](architecture/design.md) · [发行](guides/releasing.md) |
| 历史实验能证明什么 | [调度器对照](benchmarks/scheduler-comparison.zh-CN.md) · [性能报告](benchmarks/performance.zh-CN.md) · [原始数据](../benchmarks/results) |

## 源码目录

| 目录 | 当前职责 |
|---|---|
| [packages/agentkernel](../packages/agentkernel) | Node 包入口、协作子入口和 TypeScript 声明 |
| [packages/core](../packages/core) | 依赖关系、事件和派发决策 |
| [packages/runtime](../packages/runtime) | 内存团队、任务句柄和工作者执行 |
| [packages/scheduler](../packages/scheduler) | 共用的 JavaScript 工具调度器 |
| [packages/cli](../packages/cli) | 独立 Go 命令行、内部实现与可选的共享池构建配方 |
| [bindings/python](../bindings/python) | Python 进程内调度 SDK |
| [adapters/pi](../adapters/pi) | Pi 适配示例及扩展测试 |
| [integrations/paseo](../integrations/paseo) | Paseo 适配、回执、恢复用例及隔离探针 |
| [examples](../examples) | 可运行示例及 SQLite 参考宿主 |
| [tests/sdk](../tests/sdk) · [tests/integration](../tests/integration) | SDK 消费方与命令行集成测试。模块专用测试随实现保存 |
| [benchmarks](../benchmarks) | 实验工具、复现步骤和历史结果 |

根目录的 [package.json](../package.json)、[pyproject.toml](../pyproject.toml) 和 [go.mod](../go.mod) 继续负责安装与构建。packages 下的目录按职责划分，共用原有发行入口。上方的 v2 计划列有尚未实现的能力，发布情况以[开发状态](progress.md)为准。
