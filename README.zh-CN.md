<h1 align="center"><picture><source srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@ef541ae6ae465e244957d66fe7eec098a2734dbb/docs/assets/agentkernel.svg" type="image/svg+xml"><img src="docs/assets/agentkernel.svg" alt="AgentKernel" width="100%"></picture></h1>

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI on main"></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-1.24%2B-007d9c?logo=go&amp;logoColor=white" alt="Go 1.24+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-117766" alt="MIT license"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong> &nbsp; / &nbsp;
  <a href="#快速开始">快速开始</a> · <a href="docs/progress.zh-CN.md">进度</a> · <a href="docs/performance.zh-CN.md">实测</a>
</p>

**AgentKernel 让多个编程 Agent 在同一台电脑上共用一个任务队列。**
即使一个会话同时提交十条构建命令，另一个会话的小检查也能获得执行机会。命令保留原来的输入、输出和退出码。两个任务需要写入同一个构建目录时，可以共用一把具名锁。

> [!NOTE]
> **开发预览阶段。** 最近一次完整性能实测对应 RC2。当前源码还包含后续的通信协议修复。查看[开发进度与验证范围](docs/progress.zh-CN.md)和 [CI 运行记录](https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml)。

## 快速开始

支持 macOS 和 Linux。需要 Go 1.24+、Python 3.9+、Git 和 Make。macOS 还需安装 Xcode 命令行工具。首次构建会获取固定版本的 Ripsaw 源码。

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
make setup
```

`make setup` 在 `bin/` 下构建三个程序并运行 `ak doctor`。两个终端都从仓库根目录运行命令。后端会代为启动进程，仅当各方**权限和沙箱规则一致**时才能共用一个池。使用 `--trust-pool` 前请阅读[安全边界](SECURITY.md)。

**终端 A** · 确认共享端点空闲后，在前台启动优化池。这里使用 RC2 实测的 200 ms 采样周期。

```sh
./bin/ak serve --sample=200ms --ak-interactive=true
```

**终端 B** · 分别用两个根会话提交测试和一次交互式检查。

```sh
./bin/ak run --trust-pool --session build --group-by session -- go test ./... &
build_pid=$!
./bin/ak run --trust-pool --session review --group-by session \
  --transport attached --interactive -- git status --short --branch
wait "$build_pid"
./bin/ak status --json
```

输出应包含 `"pool_version":"akpool-v1"`。确认所有客户端都已完成后，运行 `./bin/ripsaw stop`。如果没有启动优化池，普通的托管命令在冷启动时会使用原版 [Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/v0.5.7)。要求使用优化池时请指定 `--transport attached`。
[查看服务设置和回退方法 →](docs/operations.md)

## 调度能力

| 需求 | 用法 | 实际行为 |
| --- | --- | --- |
| 会话公平 | `--session ROOT --group-by session` | 优化池先在项目间分配，再把同一根会话的子任务合并计算近期 CPU 用量。 |
| 优先返回短检查 | `--interactive` | 需服务端授权。两类任务都有资格运行时，交互任务优先一次，下一次轮到普通任务。 |
| 独占写入 | `--lock build-dir` | 同一池中使用相同键的任务跨项目互斥。与会话分组分开使用。 |
| 声明资源需求 | `--memory 2GiB --disk 1GiB` | 这些预估值参与准入判断，无法强制限制实际消耗。 |
| 排查或取消 | `ak status`、`ak why ID`、`ak cancel ID` | 使用完整请求号。断线后先核实原任务状态，再决定是否重试。 |

子任务沿用同一根会话键。未知命令保留原参数。只有显式提交给池的命令才参与调度。
[启动器接入示例](examples/launchers.md) · [调度设计](docs/design.md)

<details>
<summary><strong>预览 Cargo 和 Playwright 并发限制，不启动工具</strong></summary>

```sh
./bin/ak run --dry-run --cargo-jobs 4 --tool-version 1.101.0 -- cargo build
./bin/ak run --dry-run --workers 2 --tool-version 1.62.1 -- playwright test
```

实际执行时使用本机工具版本。Cargo 通过 jobserver 借还令牌，Playwright 使用固定 worker 数。原生命令显式指定的并发参数优先。新建 Cargo jobserver 或使用具名锁时，会通过辅助程序保留文件描述符。[适配规则](docs/adapters.md)

</details>

<details>
<summary><strong>离线回放一次调度决策</strong></summary>

```sh
make build
./bin/ak replay examples/replay/mixed.json
```

样例依次启动 `a → b → d → c`。其中 `b` 选择三个 worker，仍保留完整的 12 GiB 内存申请。多工具联合自动选档目前只用于[离线回放](docs/replay.md)。

</details>

## 性能实测

RC2 在一台繁忙的 Apple 芯片 Mac 上运行六种场景，固定配置下 **4,230 条受管命令全部完成**。首轮双任务混跑的吞吐比直跑低 44.28%。后续独立的 600 组实验中，差距缩至 **1.73%**。下表使用同轮随机配对结果，对照为调优后的原版 Ripsaw。

| 指标 | 配对变化 | 95% 区间 |
| --- | ---: | ---: |
| 双任务混跑吞吐 ↑ | **+7.65%** | +6.26% 至 +8.72% |
| 十比一竞争下小会话等待 P95 ↓ | **−59.28%** | −62.56% 至 −53.19% |
| 交互任务返回 P95，相对按根会话分组 ↓ | **−51.43%** | −59.46% 至 −36.08% |
| 双任务下独立前台探针 P95 ↓ | +6.18% | +1.31% 至 +13.22% |
| 持续负载下独立前台探针 P95 ↓ | +13.92% | +0.78% 至 +28.51% |

> [!WARNING]
> **独立前台延迟未达到 5% 保护目标。** 受管的交互检查更快返回时，未接入调度器的其他应用仍可能变慢。如果更看重宿主机响应，可以使用 `--ak-burst=false` 保留严格的宿主空闲检查，代价是后台任务可能重新串行。

如果原版专门为交互任务单设项目，双方差异尚无统计定论。较早的 RC1 在 Git 与 gofmt 混跑时吞吐提高 26.54%，Cargo 与 Chromium 混跑时提高 0.99%，后者的 95% 区间跨过零。

[完整结果](docs/performance.zh-CN.md) · [原始数据](bench/results) · [复现方法](bench/compare.md) · [首轮实验](docs/evaluation.zh-CN.md)

## 开发与验证

```sh
make ci
```

本地检查覆盖单元测试、竞态检测、模糊测试、实测数据复算、跨平台重复构建和本机解包验证。单独复算历史结果可用 `make evidence`，完成安装后用 `make perf` 发起新的本机诊断。

[开发进度](docs/progress.zh-CN.md) · [参与贡献](CONTRIBUTING.md) · [变更记录](CHANGELOG.md) · [安全说明](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md) · [MIT 许可证](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)

本项目独立开发，与 [thrashr888/agentkernel](https://github.com/thrashr888/agentkernel) 无关。
