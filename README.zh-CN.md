<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/agentkernel-dark.svg">
    <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/agentkernel.svg">
    <img src="docs/assets/agentkernel.svg" width="378" alt="AgentKernel">
  </picture>
</p>

<p align="center"><strong>让多个编程 Agent 在一台机器上有序运行。</strong></p>

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-1.24%2B-087e91?logo=go&amp;logoColor=white" alt="Go 1.24+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-dd5125" alt="MIT"></a>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> · <a href="docs/operations.md">文档</a> · <a href="#性能实测">性能实测</a> · <a href="README.md">English</a>
</p>

<p align="center">
  <a href="examples/lock-demo">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/lock-demo.svg">
      <img src="docs/assets/lock-demo.svg" width="100%" alt="构建任务持有 target 锁，检查任务等待。锁释放后，检查任务取得锁并读出 ready。">
    </picture>
  </a>
</p>

**AgentKernel** 让构建、测试和临时检查共用一个队列。用具名锁避免读到写了一半的文件，用会话分组让短任务在长队列里也能获得执行机会。

## 快速开始

支持 **macOS 和 Linux**。需要 Go 1.24+、Python 3.9+、Git 和 Make。macOS 还需要 Xcode 命令行工具。

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
make setup
./examples/lock-demo
```

[演示脚本](examples/lock-demo)会启动一个独立的临时池，运行两条命令，结束后自动清理。上图复现了脚本的输出。`check` 等到 `build` 释放 `target` 锁，才读出 `ready`。

## 运行自己的命令

在终端 A 确认共享端点空闲后，启动优化池。

```sh
./bin/ak serve --ak-interactive=true
```

在终端 B 提交已获授权的命令。为每个根会话分配一个稳定名称，子任务沿用该名称。只有客户端和服务端的[权限与沙箱规则一致](SECURITY.md)时，才使用 `--trust-pool`。

```sh
./bin/ak run --trust-pool --session review --group-by session \
  --interactive -- git diff --check
```

- **分配 CPU 时间**　用 `--group-by session` 在同一项目内合并计算兄弟任务的 CPU 用量。
- **让短检查先跑**　指定 `--interactive` 后，符合条件的检查可以优先一次。两类任务都在等待时，下一次轮到普通任务。
- **保护输出目录**　各写入方使用相同的 `--lock target`，替代会话分组。不同项目也能共用这个键。
- **查找等待原因**　运行 `./bin/ak status`，复制完整请求号，再用 `./bin/ak why ID` 查询或用 `./bin/ak cancel ID` 取消。

所有客户端完成后，运行 `./bin/ripsaw stop`。如果没有启动 `ak serve`，普通托管命令在冷启动时会使用原版 [Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/v0.5.7)。

[服务配置](docs/operations.md) · [Shell 和 Python 接入](examples/launchers.md) · [调度原理](docs/design.md)

<details>
<summary><strong>Cargo 和 Playwright</strong> · 预览并发限制</summary>

```sh
./bin/ak run --dry-run --cargo-jobs 4 --tool-version 1.101.0 -- cargo build
./bin/ak run --dry-run --workers 2 --tool-version 1.62.1 -- playwright test
```

以上版本号仅用于演示。实际运行时请使用本机版本。原生并发参数优先。Cargo 使用 jobserver 限制并发，Playwright 使用指定的 worker 数量。[适配规则](docs/adapters.md)

</details>

## 性能实测

RC2 在一台繁忙的 Apple 芯片 Mac 上完成了六种场景的 **4,230/4,230** 条受管命令。下表将采样周期为 200 ms 的优化池与调优后的原版 Ripsaw 配对比较。延迟 P95 越低越好。

| 场景 | 结果 |
| --- | ---: |
| 两条命令同时到达 | **吞吐提高 7.65%** |
| 小任务与另一个会话的十条命令竞争 | **等待 P95 降低 59.28%** |
| 交互检查，对比按会话分组的原版 | **返回 P95 降低 51.43%** |
| 双任务期间的独立前台探针 | P95 增加 6.18% |
| 持续负载下的独立前台探针 | P95 增加 13.92% |

**需要权衡的地方**　两项独立前台探针的延迟增幅都超过了 5% 目标。如果更看重机器的响应速度，可以使用 `--ak-burst=false` 保留严格的宿主空闲检查，代价是后台任务可能串行。

[完整结果与置信区间](docs/performance.zh-CN.md) · [原始数据](bench/results) · [复现步骤](bench/compare.md)

## 项目进度

**开发预览阶段。** 上述实测对应 RC2。当前源码还包含后续的通信协议修复。跨工具自动选档目前仅用于[离线回放](docs/replay.md)。运行 `make ci` 验证当前代码，或用 `make evidence` 复算历史结果。

[开发进度](docs/progress.zh-CN.md) · [参与贡献](CONTRIBUTING.md) · [变更记录](CHANGELOG.md) · [安全说明](SECURITY.md) · [MIT 许可](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)

<sub>本项目独立开发，与 <a href="https://github.com/thrashr888/agentkernel">thrashr888/agentkernel</a> 无关。</sub>
