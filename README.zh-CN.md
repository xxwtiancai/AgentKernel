<p align="center">
  <a href="#快速开始">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@b23760fc71c3be8835bbf465618c5b6409f5b327/docs/assets/queue.svg">
      <img src="docs/assets/queue.svg" width="100%" alt="AgentKernel 演示。Codex 在构建，Claude Code 在测试。第三条检查命令等到构建结束再启动。">
    </picture>
  </a>
</p>

<p align="center">
  <strong>让 Codex 和 Claude Code 的构建和测试自动排队。</strong><br>
  默认最多同时跑两个，空出位置再启动下一个。
</p>

<p align="center">
  <a href="#快速开始"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" alt="" width="20" height="16" align="absmiddle">接入</a> &nbsp;
  <a href="#codex-和-claude-code"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" alt="" width="20" height="16" align="absmiddle"> 验证</a> &nbsp;
  <a href="#性能实测"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" alt="" width="20" height="16" align="absmiddle">实测</a> &nbsp;
  <a href="README.md"><img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/globe.svg" alt="" width="20" height="16" align="absmiddle"> English</a>
</p>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/rocket.svg" alt="" width="35" height="28" align="absmiddle">快速开始

**AgentKernel 适合同一台电脑上同时开多个编程 Agent 的人。** 它限制的是跨项目同时运行的构建和测试条数。聊天、模型请求和普通终端不受影响。

**1. 在普通终端下载项目**　macOS 或 Linux · Go 1.24+ · Make

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
```

也可以[下载 ZIP](https://github.com/xxwtiancai/AgentKernel/archive/refs/heads/main.zip)，解压后进入目录。

<details>
<summary><strong>只想看看效果？试用时不改个人设置</strong></summary>

演示额外需要 Python 3.9+。在 AgentKernel 目录里运行这一条即可。

```sh
make demo
```

[演示](examples/queue_demo.py)会在临时目录里运行三个示例任务。看到 `3/3 done` 只表示演示完成，你的 Agent 还没有接入。

</details>

**2. 在同一个终端启用一次**

这条命令会构建客户端，更新 Shell 或 Codex 配置，并添加一条 Claude Code 启动钩子。[查看会改哪些文件](docs/agents.zh-CN.md#配置位置和撤销)。

```sh
make auto-install
```

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/terminal.svg" alt="" width="35" height="28" align="absmiddle">Codex 和 Claude Code

**3. 重启客户端，在 Agent 里打开 AgentKernel 目录。** 新建会话，把下面这句话发给它。

> 请运行 `make -C examples check`，把输出发给我。

看到 **`AgentKernel active (local)`** 就说明这次 Make 命令真的进了队列。两个客户端都用的话，分别确认一次。

**回到自己的项目**，照常让 Agent 跑 `npm test`、`pytest` 或 `make build`。不用加 `ak run`，也不用启动服务。

<details>
<summary><strong>显示 inactive？检查运行位置和工具路径</strong></summary>

普通终端会跳过队列。请在新的 Agent 会话里检查。在仓库目录运行 `./bin/ak auto status`，确认 `Tools` 里有 `make`。安装新工具后重新运行 `make auto-install`，再重启客户端。

`git status`、`npm install`、`python -m pytest` 和直接指定绝对路径的命令都不会自动排队。[支持的命令](docs/agents.zh-CN.md#哪些命令会排队)

</details>

<details>
<summary><strong>调整并发、临时跳过或卸载</strong></summary>

- **一次只跑一条**　`./bin/ak auto install --slots 1`
- **跳过这一次**　`AK_AUTO=0 npm test`
- **卸载**　`make auto-uninstall`

修改设置或卸载前先等任务结束，在普通终端的 AgentKernel 目录里操作，完成后重启客户端。

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/chart.svg" alt="" width="35" height="28" align="absmiddle">性能实测

**空出位置后，下一条命令多久能启动？** 我们让两个任务同时运行，记录其中一个结束到下一个开始的时间。每个平台在同一台机器上做了 60 组新旧版本对比。

<p align="center">
  <a href="docs/assets/handoff.zh-CN.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@cd2ceb3101955f66e96b278ecc4f87b69620ed7b/docs/assets/handoff.zh-CN.svg">
      <img src="docs/assets/handoff.zh-CN.svg" width="100%" alt="双槽交接 P95 在 Linux 上从 26.514 降至 6.459 毫秒，在 macOS 上从 41.572 降至 16.982 毫秒。">
    </picture>
  </a>
</p>

12 个 Git 检查的总耗时中位数在 **Linux 上缩短 32%**，在 **macOS 上缩短 17.74%**。这项测试只衡量本机命令的执行时间。

[数据与置信区间](docs/progress.zh-CN.md) · [测量方法](bench/README.md#local-agent-handoff) · [运行记录](https://github.com/xxwtiancai/AgentKernel/actions/runs/52129652384)

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/book.svg" alt="" width="35" height="28" align="absmiddle"> 进阶用法

如果多个任务读写同一份构建产物，或希望短检查优先执行，可以选用[共享池](docs/usage.zh-CN.md)。它支持具名锁、按会话计算 CPU 用量和交互优先。

<details>
<summary><strong>在临时池里试用文件互斥</strong></summary>

在仓库目录构建后端并运行锁演示。macOS 还需要 Xcode 命令行工具。第一次构建会下载指定版本的 Ripsaw 源码。

```sh
make setup
./examples/lock-demo
```

<p align="center">
  <a href="examples/lock-demo">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@c187827425afd06829decc5ef057b808ec8074f8/docs/assets/lock-demo.svg">
      <img src="docs/assets/lock-demo.svg" width="100%" alt="构建任务持有 target 锁，检查任务等待。锁释放后，检查任务取得锁并读出 ready。">
    </picture>
  </a>
</p>

读取任务等到写入方释放 `target` 后才读到 `ready`。只有当所有客户端与服务端的[权限及沙箱规则一致](SECURITY.md#trust-boundary)时，才能使用 `--trust-pool`。

[双终端实操](docs/usage.zh-CN.md) · [接入示例](examples/launchers.md) · [服务配置](docs/operations.md) · [工具适配](docs/adapters.md)

</details>

<details>
<summary><strong>共享池实测 · RC2 与调优原版 Ripsaw</strong></summary>

这组独立实验使用 200 毫秒配置。RC2 在一台繁忙的 Apple 芯片 Mac 上完成了全部 4,230 条受管命令。吞吐提高了，但两项独立前台探针的延迟增幅都超过了 5% 目标。

<p align="center">
  <a href="docs/assets/benchmarks.zh-CN.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/benchmarks.zh-CN.svg">
      <img src="docs/assets/benchmarks.zh-CN.svg" width="100%" alt="对比调优原版 Ripsaw，双任务和持续负载吞吐分别提高 7.65% 和 7.90%，短任务等待与交互返回 P95 分别降低 59.28% 和 51.43%，独立前台探针 P95 分别升高 6.18% 和 13.92%。">
    </picture>
  </a>
</p>

<p align="center">
  <a href="docs/assets/intervals.zh-CN.svg">
    <picture>
      <source type="image/svg+xml" srcset="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/intervals.zh-CN.svg">
      <img src="docs/assets/intervals.zh-CN.svg" width="100%" alt="六项指标相对调优原版 Ripsaw 的配对变化及 95% 置信区间，前台探针的两项区间均跨过 5% 上限。">
    </picture>
  </a>
</p>

[完整报告](docs/performance.zh-CN.md) · [原始记录](bench/results) · [复现步骤](bench/compare.md)

</details>

## <img src="https://cdn.jsdelivr.net/gh/xxwtiancai/AgentKernel@74201d1813be089d721da6323fab4171aa5e3627/docs/assets/icons/flag.svg" alt="" width="35" height="28" align="absmiddle">项目进度

**开发预览版** · macOS 和 Linux · [开发进度](docs/progress.zh-CN.md) · [变更记录](CHANGELOG.md) · [参与贡献](CONTRIBUTING.md) · [安全说明](SECURITY.md)

<p align="center">
  <a href="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml"><img src="https://github.com/xxwtiancai/AgentKernel/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-1.24%2B-087e91?logo=go&amp;logoColor=white" alt="Go 1.24+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-dd5125" alt="MIT"></a>
</p>

<sub>本项目独立开发，与 <a href="https://github.com/thrashr888/agentkernel">thrashr888/agentkernel</a> 无关。</sub>
