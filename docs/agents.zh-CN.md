# 让 Codex 和 Claude Code 自动排队

[English](agents.md) · [中文首页](../README.zh-CN.md) · [手动提交与具名锁](usage.zh-CN.md)

如果你同时开着 Codex 和 Claude Code，一个在编译，另一个在跑测试，两个工具各自选择的并发度可能把机器占满。自动接入后，你仍然可以直接说「跑一下 `npm test`」。匹配的命令先等一个空位，然后在原来的工作目录和沙箱里执行。

## 配置一次

在可信的 AgentKernel 源码目录里用平时的终端运行。只用默认的本地模式时，构建一个 CLI 就够了。如果已经跑过 `make demo` 或 `make setup`，可以跳过第一行。

```sh
make build
./bin/ak auto install
./bin/ak auto status
```

**重启两个客户端，再打开新会话。** 默认上限是同一用户的两个顶层命令，跨项目共享。第三个命令会等前两个中的任意一个退出。想一次只跑一个，用 `./bin/ak auto install --slots 1`。可选范围为 1 到 32，调整前请先等已有任务结束。

安装器只为当前 `PATH` 上能找到的工具创建入口，`Tools` 会列出它们。新增工具或升级 AgentKernel 后再运行一次安装命令即可。普通终端无需修改系统工具，也无需启动常驻服务。

执行槽满时，只有一个等待者负责接收下一个空位，后来者不能绕过它。其余等待者之间不保证严格先到先得。[测量方法及适用范围](../bench/README.md#local-agent-handoff)

## 确认真的接入了

在项目有 `test` 目标的前提下，分别让两个 Agent 执行下面这条命令。诊断开关只对本次调用生效。

```sh
AK_AUTO_TRACE=1 make test
```

标准错误会出现类似 `ak auto: agent=codex tool=make mode=local waited_ms=0` 的一行。它包含工具名和等待时间，不记录命令参数。任务运行时，在 AgentKernel 源码目录执行 `./bin/ak auto status` 可以查看占用情况。若没有诊断行，检查安装时的工具列表、客户端是否重启、实际执行的命令是否使用了绝对路径，以及项目是否重设了 `PATH`。

在 macOS 上用 Codex CLI 0.180.0 和 Claude Code 2.1.150 做了双客户端验证。本地固定的模型回复只要求各自执行一次 `make test`。两个真实客户端的沙箱标记均保留，测试目标各运行约 3 秒。单槽时两次执行没有重叠，双槽时重叠约 3 秒。这个实验验证排队行为。首页 RC2 性能图针对另一套显式共享池实验。

## 哪些命令会排队

| 常见命令 | 处理方式 |
| --- | --- |
| `make test`、`go build`、`go test`、`cargo check`、`cargo test` | 进入本地队列 |
| `npm test`、`npm run build`、`pnpm test`、`yarn build`、`bun test` | 进入本地队列 |
| `pytest`、`npx playwright test`、`cmake --build build`、`ctest`、`ninja` | 进入本地队列 |
| `git status`、`npm install`、`npm run dev`、`go env`、`make clean` | 直接执行 |
| `python -m pytest`、`./node_modules/.bin/playwright test`、内置工具或远程任务 | 不经过已安装的入口 |

[匹配规则](../internal/autorun/match.go)只检查已经分开的参数。管道、重定向和引号仍由原来的 shell 处理。直接调用路径、别名、虚拟环境或客户端改写 `PATH` 都可能改变匹配结果。常见的监听、帮助和交互模式会跳过。脚本内部行为无法仅凭名字判断，长时间监听的测试请主动跳过。一个受管构建再启动测试时，不会为子命令重复占位。

## 配置位置和撤销

- Codex 使用 Zsh 时，安装器在 `~/.zshenv` 和 `~/.zprofile` 添加带标记的条件块。只在检测到 Codex 会话时才把专用入口放到 `PATH` 前面。
- Codex 使用 Bash 时，用 `./bin/ak auto install --shell bash`。安装器在 [Codex 配置](https://developers.openai.com/codex/config-advanced/)的 `shell_environment_policy.set` 下设置 `BASH_ENV`。遇到已有的冲突设置或无法可靠编辑的 TOML 时会停止。默认读取 `~/.codex/config.toml`，也支持 `CODEX_HOME`。
- Claude Code 通过 [SessionStart](https://code.claude.com/docs/en/hooks#persist-environment-variables) 和 `CLAUDE_ENV_FILE` 给后续 shell 命令设定路径。安装器向 `~/.claude/settings.json` 或 `CLAUDE_CONFIG_DIR` 下的配置添加一条钩子，不修改审批和沙箱。禁用钩子的会话不会加载它。

临时跳过一次调度时，在命令前加 `AK_AUTO=0`。要卸载，请先等排队和运行中的任务结束，再从普通终端进入源码目录。

```sh
./bin/ak auto uninstall
```

卸载时保持安装时的 `HOME`、`CODEX_HOME` 和 `CLAUDE_CONFIG_DIR`。如果有任务正在等待或运行，命令会报忙，等任务结束后可安全重试。卸载后重启两个客户端，让已经打开的会话清除旧的路径缓存。

- **保留用户配置。** 只移除本次安装添加的 Zsh 配置块、Codex Bash 设置和 Claude Code 启动钩子。用户原有的空文件、其他钩子、审批和沙箱规则，以及安装后新增的设置都会保留。
- **清理本次安装。** 删除私有客户端、命令入口、Bash 启动脚本、槽位文件和启用清单。只在确认是安装器创建且已经空置时，才清理配置文件和目录。源码目录和独立安装的 Ripsaw 不受影响。
- **处理冲突。** 如果受管文件被替换、链接到其他文件或被手工改写，先检查报错指出的路径。解决冲突后重新卸载，避免直接删除整个配置目录。

旧版卸载后如果只剩私有程序和入口，可用新版再次卸载。旧版没有记录哪些空配置文件或 JSON 容器在安装前就存在，所以会保留归属不明的空项。

## 可选的 Ripsaw 共享池

本地槽位只限制顶层命令数，不限制单个工具内部的线程数，也不承诺严格的排队顺序、会话公平性或交互优先。要用具名锁或交互优先，请看[显式命令示例](usage.zh-CN.md)。

只有确认所有参与者与池的[权限完全一致](../SECURITY.md#trust-boundary)时，才能把自动接入转到共享池。在独立终端启动 `./bin/ak serve` 后，可从已执行 `make setup` 的仓库目录启动一个可信客户端。

```sh
AK_RIPSAW="$PWD/bin/ripsaw" AK_AUTO=pool AK_TRUST_POOL=1 codex
```

该模式复用 `ak run`，使用可用的客户端会话号分组。检测到受限环境时拒绝转交。不要关闭沙箱来启用它，也不要全局设置这些变量。通过 `ak status` 查看共享池，通过 `ak auto status` 查看本地槽位。
