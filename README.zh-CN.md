<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/agentkernel-dark.svg">
    <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/agentkernel.svg">
    <img src="docs/assets/agentkernel.svg" width="378" alt="AgentKernel">
  </picture>
</p>

<p align="center"><strong>让多个编程 Agent 的构建和测试共用一个本地队列。</strong></p>

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-1.24%2B-087e91?logo=go&amp;logoColor=white" alt="Go 1.24+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-dd5125" alt="MIT"></a>
</p>

<p align="center">
  <a href="#快速开始"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" width="20" height="16" align="absmiddle" alt="">开始</a> &nbsp;
  <a href="docs/usage.zh-CN.md"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" width="16" height="16" align="absmiddle" alt=""> 使用指南</a> &nbsp;
  <a href="#性能实测"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" width="20" height="16" align="absmiddle" alt="">实测</a> &nbsp;
  <a href="README.md"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/globe.svg" width="16" height="16" align="absmiddle" alt=""> English</a>
</p>

<p align="center">
  <a href="examples/lock-demo">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/lock-demo.svg">
      <img src="docs/assets/lock-demo.svg" width="100%" alt="构建任务持有 target 锁，检查任务等待。锁释放后，检查任务取得锁并读出 ready。">
    </picture>
  </a>
</p>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" width="26" height="26" align="absmiddle" alt=""> 什么时候用

如果多个编程 Agent 或终端在同一台机器上抢 CPU，或者同时读写同一份构建产物，可以把这些命令交给 **AgentKernel** 的本地队列。

- **一个 Agent 连发十个测试，另一个一直在等。** 用 `--group-by session` 合并计算同一会话的 CPU 用量，给其他会话执行的机会。
- **你只想查一下 Git 状态，前面却排着一串构建。** 给短检查加 `--interactive`，让它有机会先跑一次，不打断已经运行的任务。
- **检查读到了只写了一半的文件。** 给写入和读取命令加同一把 `--lock`，让它们错开执行。

日常构建可以[一次配置，自动排队](#codex-和-claude-code)，需要指定会话、优先级或锁时用 `ak run`。如果只跑一个构建，通常用工具自带的并发选项就够了。

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" width="35" height="28" align="absmiddle" alt="">快速开始

支持 **macOS 和 Linux**。需要 Go 1.24+、Python 3.9+、Git 和 Make。macOS 还需要 Xcode 命令行工具。

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
make setup
./examples/lock-demo
```

[演示脚本](examples/lock-demo)会创建独立的临时池。看到 `check   waiting   target`，再看到 `check   output    ready`，说明读取方等到写入方释放锁后才读到文件。演示结束会自动清理，不会留下后台服务。

### Codex 和 Claude Code

构建完成后，在平时使用的终端进入仓库，**只需配置一次**。

```sh
./bin/ak auto install
```

重启两个客户端。以后直接让 Agent 跑 `make test`、`npm run build` 或 `pytest`。匹配的命令默认共用两个执行槽，保留原来的沙箱，无需启动服务或设置 `--trust-pool`。

用 `./bin/ak auto status` 查看已识别工具和占用情况，任务结束后用 `./bin/ak auto uninstall` 移除接入配置和私有文件。[支持范围、验证方法和共享池模式](docs/agents.zh-CN.md)

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/terminal.svg" width="35" height="28" align="absmiddle" alt="">运行自己的命令

如果需要按会话调度、交互优先或具名锁，可以选择下面的共享池。

**终端 A**　进入 AgentKernel 仓库，先查看有没有正在运行的池。

```sh
./bin/ak status --json
```

如果 `running` 为 `false`，启动优化池并保持终端打开。如果已经有池在运行，先[检查现有服务](docs/operations.md#select-the-server)，避免打断别人的任务。

```sh
./bin/ak serve --ak-interactive=true
```

**终端 B**　也进入 AgentKernel 仓库。确认池和所有调用方的[权限与沙箱规则一致](SECURITY.md#trust-boundary)后，给平时的 `go test` 命令加上前缀。`--` 后面的命令会在调用方的当前目录执行。

```sh
./bin/ak run --trust-pool --session tests --group-by session \
  -- go test -count=1 ./...
```

**另一个 Agent 或终端**　趁测试还在跑，在同一仓库用另一个会话名提交短检查。Git 会输出当前分支。以后同一会话的任务继续沿用这个名字。

```sh
./bin/ak run --trust-pool --session review --group-by session \
  --interactive -- git status --short --branch
```

**换成你的项目**　在每个终端先进入可信的 AgentKernel 仓库，运行 `export PATH="$PWD/bin:$PATH"`，再切到你的项目。把 `./bin/ak` 换成 `ak`，把 `--` 后面的内容换成原来的命令。接入 Agent 时，在启动已获批准的工具命令那一步加上这个前缀。

用 `ak status` 看当前队列，用 `ak why ID` 查看等待原因。所有调用方都结束后，通过 `ak status --json` 确认 `runs` 为空且 `other_runs` 为零，再用 `ripsaw stop` 停掉自己启动的池。没有启动优化池时，普通托管命令可能自动启动[原版 Ripsaw](https://github.com/shreeve/ripsaw/tree/v0.5.7)。

[**双终端实操指南**](docs/usage.zh-CN.md) · [Shell 和 Python 接入](examples/launchers.md) · [服务配置](docs/operations.md) · [调度原理](docs/design.md)

<details>
<summary><strong>Cargo 和 Playwright</strong> · 预览并发限制</summary>

```sh
./bin/ak run --dry-run --cargo-jobs 4 --tool-version 1.101.0 -- cargo build
./bin/ak run --dry-run --workers 2 --tool-version 1.62.1 -- playwright test
```

以上版本号仅用于演示。实际运行时请使用本机版本。原生并发参数优先。Cargo 使用 jobserver 限制并发，Playwright 使用指定的 worker 数量。[适配规则](docs/adapters.md)

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" width="35" height="28" align="absmiddle" alt="">性能实测

RC2 在一台繁忙的 Apple 芯片 Mac 上跑完了六种场景的 **4,230 / 4,230** 条受管命令。下图对比了 200 ms 配置与调优后的原版 Ripsaw。

<p align="center">
  <a href="docs/assets/benchmarks.zh-CN.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/benchmarks.zh-CN.svg">
      <img src="docs/assets/benchmarks.zh-CN.svg" width="100%" alt="对比调优原版 Ripsaw，双任务和持续负载吞吐分别提高 7.65% 和 7.90%，短任务等待与交互返回 P95 分别降低 59.28% 和 51.43%，独立前台探针 P95 分别升高 6.18% 和 13.92%。">
    </picture>
  </a>
</p>

**吞吐提高了，前台延迟仍超标。** 两项独立前台探针的 P95 增幅都超过了 5% 目标。更看重前台响应时，可以用 `--ak-burst=false` 保留严格的空闲检查，后台任务可能因此串行。

<details>
<summary>查看配对变化和 95% 置信区间</summary>

柱长表示各配置的实测值。吞吐和探针的百分比先在每组配对中计算，再取中位数，因此可能与两根柱子直接相除的结果不同。两项会话指标比较两边的 P95。第一项测一个短任务与另一会话的十个任务竞争时等了多久，第二项测交互检查从提交到返回的时间，原版按会话分组。

<p align="center">
  <a href="docs/assets/intervals.zh-CN.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/intervals.zh-CN.svg">
      <img src="docs/assets/intervals.zh-CN.svg" width="100%" alt="六项指标相对调优原版 Ripsaw 的配对变化及 95% 置信区间，前台探针的两项区间均跨过 5% 上限。">
    </picture>
  </a>
</p>

圆点表示相对调优原版的变化，横线表示对配对区组进行 2,000 次自助重采样得到的 95% 置信区间。零线左侧表示数值下降，右侧表示上升。

</details>

[完整结果与置信区间](docs/performance.zh-CN.md) · [原始数据](bench/results) · [复现步骤](bench/compare.md)

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/flag.svg" width="35" height="28" align="absmiddle" alt="">项目进度

**开发预览阶段。** 上述实测对应 RC2。当前源码还包含后续的通信协议修复。跨工具自动选档目前仅用于[离线回放](docs/replay.md)。运行 `make ci` 验证当前代码，或用 `make evidence` 复算历史结果。

[开发进度](docs/progress.zh-CN.md) · [参与贡献](CONTRIBUTING.md) · [变更记录](CHANGELOG.md) · [安全说明](SECURITY.md) · [MIT 许可](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)

<sub>本项目独立开发，与 <a href="https://github.com/thrashr888/agentkernel">thrashr888/agentkernel</a> 无关。</sub>
