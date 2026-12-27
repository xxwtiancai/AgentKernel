# AgentKernel

**让同一台电脑上的多个编程 Agent 共用一个本地命令队列。**

[English](README.md) · [使用与恢复](docs/operations.md) · [设计依据](docs/design.md) · [实测结果](docs/performance.zh-CN.md) · [CI](.github/workflows/ci.yml) · [参与贡献](CONTRIBUTING.md)

一个终端在编译 Rust，另一个终端又要跑浏览器测试。两边各自判断机器是否空闲，很容易把同一份余量分配两次。通过 `ak` 提交的命令可以共用一份 CPU 预算，声明内存和临时磁盘需求，并对指定的共享目录互斥。命令仍在前台执行，其他终端可以查看等待原因或取消指定请求。

**开发预览版** · macOS 与 Linux · Go 1.24+ · MIT

CLI 只依赖 Go 标准库。默认后端是 [Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/v0.5.7)。显式启动 `ak serve` 后，优化池在原有调度循环内执行二级公平、有限交互优先和第二条命令的准入判断。普通 `ak run` 不会替换正在运行的池。

## 实测结果

在同一台繁忙的 Apple 芯片 Mac 上，首轮实现的双任务吞吐比直跑低 44.28%。当前 `v0.2.0-rc.2` 在 **600 组**复测中把差距缩到 **1.73%**，比调优后的原版 Ripsaw 快 **7.65%**。44.28% 来自历史测试，其余数字均为各自同轮的配对比较。

| 对比调优原版 Ripsaw | 交付包结果 | 95% 区间 |
| --- | ---: | ---: |
| 双任务吞吐 | +7.65% | +6.26% 至 +8.72% |
| 双任务独立前台探针全程 P95 | +6.18% | +1.31% 至 +13.22% |
| 十比一竞争，小会话启动等待 P95 | −59.28% | −62.56% 至 −53.19% |
| 显式交互请求完整返回 P95 | −51.43% | −59.46% 至 −36.08% |

固定 200 ms、无额外 nice 增量的优化池完成了 4,230/4,230 条受管命令。**前台并未全部达标。** 双任务和连续到达时，独立探针的 P95 增幅超过 5%。短会话和显式交互请求的改善不能代替独立前台指标。若机器饱和时的绝对延迟最重要，可用 `--ak-burst=false` 保留严格的宿主空闲限制，代价是吞吐可能下降。

[完整评估](docs/performance.zh-CN.md)保留每轮数据、不同配置和失败案例。早期候选包的 Git 和 gofmt 吞吐比调优原版高 26.54%。Cargo 与 Chromium 同周期复测变化为 +0.99% [−0.44%, +2.79%]，没有确认领先。

## 快速试用

已取得[原生运行包](docs/releasing.md)时，可在解压目录直接使用 `./ak doctor`，下文的 `./bin/ak` 改用 `./ak`。包内已包含三个程序，无需本地编译。

从源码构建时，在仓库根目录运行以下命令。需要 Go 1.24+、Git、Make 和 Python 3.9+。macOS 构建后端还需要 Xcode 命令行工具。`ak`、`ripsaw` 和 `ak-pool` 都生成在当前目录的 `bin/` 中，无需修改全局 PATH，也不会注册系统服务。

```sh
make setup
./bin/ak doctor
```

请先确认不同终端显示相同的池 ID，且它们与后端的**执行权限一致**。后端会代为启动命令。即使 Unix 用户相同，沙箱和审批权限也可能不同。只有确认权限一致时才使用 `--trust-pool`。接入前请阅读[安全说明](SECURITY.md)。

### 启用优化池

先确认共享端点没有活动的后端。在终端 A 中启动前台服务。

```sh
./bin/ak serve --sample=200ms --ak-interactive=true
```

在终端 B 中提交一次交互检查。每个根会话使用稳定的会话键，子任务沿用该键。普通后台任务省略 `--interactive`。

```sh
./bin/ak run --trust-pool --transport=attached --session review \
  --group-by session --interactive -- /bin/echo ready
./bin/ak status --json
```

检查 `pool_version` 是否为 `akpool-v1`。这里使用上表的 200 ms 设置。省略该选项时采样周期为 100 ms。仅显式指定 `--ak-nice` 才会尝试降低新后台命令的调度优先级。未启动优化池时，普通托管命令在冷启动时仍会使用原版 Ripsaw。要求 `--transport=attached` 时，优化通道不可用就会报错。切换前请查看[运行与回退说明](docs/operations.md)。

### 在任一后端验证互斥

使用两个客户端终端。若启动了前台服务，请将它保留在独立终端。先在客户端 A 中占用一个具名资源 20 秒。

```sh
./bin/ak run --trust-pool --session build --lock shared-target -- sleep 20
```

在客户端 B 中申请同一资源并查看队列。

```sh
./bin/ak run --trust-pool --session check --lock shared-target -- echo ready &
./bin/ak status
```

如果后台客户端尚未登记，再运行一次 `./bin/ak status`。两个请求都出现后，第二条命令会显示等待原因 `label limit`。第一条结束后，第二条才打印 `ready`。从状态列表复制完整的 `ak_…` 请求号并赋给 `ID`，即可查看详情或取消仍在运行的请求。

```sh
./bin/ak why "$ID" --json
./bin/ak cancel "$ID"
```

也可以通过 `--id-file` 将请求号写入一个新文件，不占用原命令的标准输出。请求号只说明客户端生成了此次请求。遇到断线先按原请求号核实状态，避免重复写入。

[接入示例](examples/launchers.md)提供了 Shell 和 Python 两种调用方式。

## 常见用法

| 场景 | 选项 | 实际效果 |
| --- | --- | --- |
| 多个命令互斥写入同一目录 | `--lock KEY` | 所有接入同一池、显式使用该键的任务一次只放行一个 |
| 已知瞬时内存和磁盘开销 | `--memory 2GiB --disk 1GiB` | 提交固定内存预估和工作目录所在卷的空间预估 |
| 同项目某个会话连发许多任务 | `--session ROOT --group-by session` | 优化池先在项目间分配，再在项目内按根会话累计 CPU 用量 |
| 已在池中执行的任务再次调用 `ak` | 内层不重复指定资源 | 继承已有授权和可用的父级 jobserver，避免自锁 |
| 短命令无需调度 | `--direct` 或直接执行原命令 | 不申请预算，不改参数 |

默认按项目分组。仅使用 `--session` 时，会话标识用于关联请求并传给子进程。启用会话分组后，优化池保留项目级份额。原版 Ripsaw 会把不同根会话分别映射为项目，拥有大量会话的项目可能获得更多机会。应由启动器分配稳定的根会话键，避免为每个子任务生成新键。不要把提示词、凭据或个人信息用作键名。

### Cargo 和 Playwright

先预览。下面的版本号仅用作示例，预览不会启动工具或后端。

```sh
./bin/ak run --dry-run --cargo-jobs 4 --tool-version 1.101.0 -- cargo build
./bin/ak run --dry-run --workers 2 --tool-version 1.62.1 -- playwright test
```

在实际项目目录里，使用已安装的 `ak` 或它的绝对路径，并传入本机工具的版本。

```sh
ak run --trust-pool --session rust --cargo-jobs 4 \
  --tool-version "$(cargo --version)" -- cargo build

ak run --trust-pool --session web --workers 2 \
  --tool-version "$(playwright --version)" -- playwright test
```

Cargo 通过 jobserver 借还令牌，Playwright 使用启动时确定的 worker 数。原命令显式指定的并发参数优先。包装脚本、未知版本和配置不明确的情况会保留参数。命令的并发档位、实际 CPU 消耗和系统强制配额是三个不同指标。详见[适配规则](docs/adapters.md)。

## 离线验证方案

```sh
make build
./bin/ak replay examples/replay/mixed.json
```

样例启动顺序为 `a → b → d → c`。放行 `a` 后剩余 4 个 CPU 单位，`b` 选择 3 路档位，仍保留 12 GiB 内存预算。`d` 可以越位一次，直到 `d` 和 `a` 都结束，`c` 才有足够空间启动。

[回放说明](docs/replay.md)还包括同刻到达、十比一会话扇出、采样丢失和空闲恢复。在线执行使用固定的工具并发参数。多工具联合选档和多资源前瞻仍只用于离线实验。

## 已验证的范围

- [集成测试](integration/foreground_test.go)覆盖独立调用进程共用一个池、标准流和参数、排队与运行中取消、任务号复用、断线、池崩溃及嵌套调用。
- [真实工具验证](bench/tools/README.md)记录 Cargo 构建脚本重叠数量和 Playwright worker 进程数，包含原生参数优先的检查。
- [原始配对实验](docs/evaluation.zh-CN.md)保留失败任务，并与直跑、固定并发及配置过的原版 Ripsaw 比较。现有结果不能证明所有工作负载都会加速。

在源码根目录运行 `make ci` 即可完成本机检查，包含两种后端、竞态与模糊测试、归档结果复算、四平台重复构建和本机解包验证。产物单独存放在 `dist/ci/`。只检查两类后端可用 `make verify`。需要实测速度时，`make perf` 会在新建的 `measurements/` 下生成三组本机复测数据，并在完整区组结束后显示进度。

只调度显式接入的单机前台命令。跨机器、任意进程抢占、独立守护进程管理以及业务正确性判断均不在本版范围内。后端若意外退出，已有进程可能存活。请按[恢复说明](docs/operations.md)核实，不要直接重交。

[MIT 许可证](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md) · [安全说明](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md) · [变更记录](CHANGELOG.md)

这是独立的本地调度工具，与同名的 [thrashr888/agentkernel](https://github.com/thrashr888/agentkernel) 项目无关。
