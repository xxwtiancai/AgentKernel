# AgentKernel

**让同一台电脑上的多个编程 Agent 共用一个本地命令队列。**

[English](README.md) · [使用与恢复](docs/operations.md) · [设计依据](docs/design.md) · [实测结果](docs/evaluation.zh-CN.md) · [参与贡献](CONTRIBUTING.md)

一个终端在编译 Rust，另一个终端又要跑浏览器测试。两边各自判断机器是否空闲，很容易把同一份余量分配两次。通过 `ak` 提交的命令可以共用一份 CPU 预算，声明内存和临时磁盘需求，并对指定的共享目录互斥。命令仍在前台执行，其他终端可以查看等待原因或取消指定请求。

**开发预览版** · macOS 与 Linux · Go 1.24+ · MIT

在线执行复用 [Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/v0.5.7)。Go 模块只依赖标准库。实验性策略可以单独回放，不会自动改变实际任务的启动顺序。

## 快速试用

在仓库根目录运行以下命令。需要 Go 和 Make，macOS 构建后端还需要 Xcode 命令行工具。两个程序都安装在当前目录的 `bin/` 中，无需修改全局 PATH，也不会注册系统服务。

```sh
make setup
./bin/ak doctor
```

请先确认不同终端显示相同的池 ID，且它们与后端的**执行权限一致**。后端会代为启动命令。即使 Unix 用户相同，沙箱和审批权限也可能不同。只有确认权限一致时才使用 `--trust-pool`。接入前请阅读[安全说明](SECURITY.md)。

在终端 A 中占用一个具名资源 20 秒。

```sh
./bin/ak run --trust-pool --session build --lock shared-target -- sleep 20
```

在终端 B 中申请同一资源并查看队列。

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
| 同项目某个会话连发许多任务 | `--session ROOT --group-by session` | 为每个项目与根会话组合建立独立的上游公平账户，需各调用方一致使用 |
| 已在池中执行的任务再次调用 `ak` | 内层不重复指定资源 | 继承已有授权和可用的父级 jobserver，避免自锁 |
| 短命令无需调度 | `--direct` 或直接执行原命令 | 不申请预算，不改参数 |

默认按项目分组。仅使用 `--session` 时，会话标识用于关联请求并传给子进程。按会话分组会改变多项目之间的份额，拥有大量会话的项目可能获得更多机会。应由启动器分配稳定的根会话键，避免为每个子任务生成新键。不要把提示词、凭据或个人信息用作键名。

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

[回放说明](docs/replay.md)还包括同刻到达、十比一会话扇出、采样丢失和空闲恢复。首波联合选档和项目内二级公平目前仅在回放中生效。

## 已验证的范围

30 组本机复测中，具名锁场景完成 120/120，直接争用时完成 65/120，配置过的原版 Ripsaw 也完成了 120/120。同一个项目内改用会话分组后，小会话的启动等待缩短。使用受限的双 CPU 池时，混合负载吞吐低于直跑。请结合[完整的对照与不确定性](docs/evaluation.zh-CN.md)选择设置。

- [集成测试](integration/foreground_test.go)覆盖独立调用进程共用一个池、标准流和参数、排队与运行中取消、任务号复用、断线、池崩溃及嵌套调用。
- [真实工具验证](bench/tools/README.md)记录 Cargo 构建脚本重叠数量和 Playwright worker 进程数，包含原生参数优先的检查。
- [配对实验](docs/evaluation.zh-CN.md)保留失败任务，并与直跑、固定并发及配置过的原版 Ripsaw 比较。现有结果不能证明所有工作负载都会加速。

完成 `make setup` 后，使用 Python 3.9+ 运行 `make verify` 即可执行本地检查。

只调度显式接入的单机前台命令。跨机器、任意进程抢占、独立守护进程管理以及业务正确性判断均不在本版范围内。后端若意外退出，已有进程可能存活。请按[恢复说明](docs/operations.md)核实，不要直接重交。

[MIT 许可证](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md) · [安全说明](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md) · [变更记录](CHANGELOG.md)

这是独立的本地调度工具，与同名的 [thrashr888/agentkernel](https://github.com/thrashr888/agentkernel) 项目无关。
