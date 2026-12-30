# 让多个编程 Agent 共用一条本地队列

[English](agents.md) · [中文首页](../../README.zh-CN.md) · [手动提交与具名锁](usage.zh-CN.md)

如果你同时开着 Codex 和 Claude Code，一个在编译，另一个在跑测试，两个工具各自选择的并发度可能把机器占满。自动接入后，你仍然可以直接说「跑一下 `npm test`」。匹配的命令先等一个空位，然后在原来的工作目录和沙箱里执行。

## 一次接入多个 Agent

在可信源码目录运行一次 `make connect`。它会构建客户端，从 PATH 中查找 `codex`、`claude`、`gemini`、`opencode`、`copilot` 和 `cursor-agent`，只接入实际找到的命令。**新开终端**，照常输入原来的命令启动各 Agent，让它们在本仓库运行 `make -C examples check`。不同仓库的任务也共享队列。普通终端中直接输入的 `make` 等命令仍然照常执行。

如需先预览，或只接入指定的几个 Agent，可以改用以下步骤。

```sh
make build
./bin/ak connect --dry-run
./bin/ak connect codex claude
./bin/ak auto status --json
```

- 显式指定时，所有命令都必须已安装。可以用 `./bin/ak connect my-agent` 追加其他 CLI，只填可执行文件名，参数留到启动时传入。移动程序后重新接入即可，其他已接入程序和槽位上限都会保留。
- 每次启动自动获得新的会话标识。同一个常驻 Agent 进程中的多段对话可能共用标识。子进程需能访问私有安装目录并继承 PATH 和环境。
- 启动目录由 `~/.bashrc` 或 `~/.zshrc` 加入 PATH。未由原生集成管理时，Zsh 还会在 `~/.zprofile` 加入仅对已接入 Agent 生效的路径设置。启动后的非交互 Bash 在没有原有 `BASH_ENV` 时使用私有脚本。此模式不会改写 Agent 可执行文件、审批设置或厂商配置。
- 新开终端执行 `command -v codex`，正常路径以 `agentkernel/auto/launchers/codex` 结尾。已有同名别名、函数或不读取 `~/.bashrc` 的登录 Bash 都可能绕过入口。这时可以使用输出中的绝对路径。还需通过 Agent 实际执行工具确认生效。
- 用 `./bin/ak disconnect gemini` 移除一个入口，或用 `./bin/ak disconnect` 移除全部入口。两者都保留本地队列。用 `make auto-uninstall` 完整卸载，然后重启旧终端。遇到手动改过的入口文件或无法确认归属的配置，会停止更新。

## Orca 和其他 IDE

如果 IDE 支持自定义 Agent 启动命令，可以只生成私有入口，完全不改 Shell 启动配置。已经接入过的用户可直接使用状态中列出的路径，或先断开已有入口再切换模式。

```sh
make build
./bin/ak connect --no-hooks
./bin/ak auto status --json
```

在 [Orca 的 Settings → Agents](https://orca.dev/docs/settings) 中，将每个客户端的 **Command** 设为 JSON 中 `launchers` 下对应的绝对路径。保留原有参数、环境和权限模式。远程工作区需要在真正执行工具的主机上配置。重启客户端，再运行一次真实构建确认生效。使用内置工具执行器的 IDE 可能绕过 CLI。卸载前请恢复原 Command。AgentKernel 不会自动改动 Orca 设置。

## 私有队列

如果你用自定义 Agent 启动器、任务执行器或构建脚本，希望保持个人启动配置不变，可以在可信源码目录使用以下方式。它和下方自动接入二选一。

```sh
make build
./bin/ak auto install --no-hooks
./bin/ak agent --session review -- sh -c 'make -C examples check'
./bin/ak exec --session tests -- go test ./packages/cli/internal/replay
./bin/ak auto status --json
```

- `ak agent --session review -- 你的启动命令` 直接启动 Agent，本身不占执行槽。Agent 保留 PATH 和环境变量时，它调用的受支持构建与测试才会进入队列。登录 Shell、经过滤的环境、绝对路径或远程执行都可能绕过入口，请用跟踪信息确认。
- `ak exec --session review -- python3 custom_check.py` 直接调度指定的前台命令，适合支持列表之外的工具。两个入口都能复用现有的自动安装。调用方仍负责审批、沙箱、工作目录和参数。
- `ak agent` 自动生成新会话标识。需要让多次启动共享同一标识时，可通过 `--session` 或 `AK_SESSION` 指定。未指定时，`exec` 使用检测到的 Agent 身份，没有身份则共用手动任务分组。嵌套调用复用父任务的执行机会。
- 非紧急任务可在 `--` 前加 `--background`。包装器在启动后尝试将子进程的 nice 值调到至少 8，启动器自身优先级不变。此时子进程可能已经创建其他线程。系统拒绝调整时任务仍会继续。设置 `AK_AUTO_TRACE=1` 可查看结果。默认保留正常优先级。
- `ak auto status --json` 显示并发上限、槽位占用、等待命令数，以及当前预算。快照不包含命令参数或会话标识，实际放行时会再次检查。

私有安装在 `~/.local/share/agentkernel/auto` 中保存客户端、命令入口、锁文件、模式标记和安装清单。等任务结束后执行 `./bin/ak auto uninstall` 清理，重启旧会话以清除路径缓存。切换接入模式前需要卸载原模式。

## 配置一次

在**普通终端**里进入可信的 AgentKernel 源码目录。需要 macOS 或 Linux、Zsh 或 Bash、Go 1.24+ 和 Make。下面这条命令会构建客户端、识别终端里能找到的工具，并更新当前用户的[启动配置](#配置位置和撤销)。同一用户的多个项目只需接入一次。

```sh
make auto-install
```

看输出里的 `Tools` 一行，确认有 `make` 和你常用的工具。安装时找不到的工具不会被接入。增加工具或更新源码后，重新执行一次安装命令。无需先跑演示，也无需启动共享池。

## 确认真的接入了

**重启客户端。** 在 Codex 或 Claude Code 中打开 AgentKernel 目录，新建会话，发送下方这句话。两种客户端都用的话，分别检查一次。

> 请运行 `make -C examples check`，把输出发给我。

[示例目标](../../examples/Makefile)只检查当前这次调用，不会运行你项目里的测试，也不会修改设置。

| 看到的输出 | 含义与处理方法 |
| --- | --- |
| `AgentKernel active (local)` | 这条 Make 命令使用了本地执行槽，可以回到自己的项目照常工作。 |
| `AgentKernel inactive` | 这次没有排队。确认检查是在重启后的 Agent 新会话中执行，未设置 `AK_AUTO=0`，并检查 `./bin/ak auto status` 列表中有没有 `make`。 |
| `AgentKernel active (pool)` | 这次命令由[共享池](#可选的-ripsaw-共享池)管理。 |
| `No such file or directory` | 检查 Agent 当前打开的目录是否包含 `examples/Makefile`。 |

**检查自己项目中的具体工具。** Make 检查通过只说明 Make 已接入。如果你的项目使用 npm 测试，可以让 Agent 执行下面的命令，查看实际调度路径和等待时间。

```sh
AK_AUTO_TRACE=1 npm test
```

诊断信息类似 `ak auto: agent=codex tool=npm mode=local waited_ms=0 policy=balanced limit=2 yields=0`。其中 `waited_ms=0` 表示当时无需等待。如果没有诊断信息，检查命令是否使用了绝对路径，以及项目是否修改了 `PATH`。

## 管理队列

运行 `./bin/ak auto status` 可以看到占用数、等待数，以及现在启动任务能拿到的资源额度。在普通终端看到 `Outside an agent shell` 是正常的。

- **新安装**　4 核及以上默认最多同时跑 3 条命令，较小的机器最多 2 条。实际并发最低可降至 1。要改上限，等任务结束后运行 `./bin/ak auto install --slots 2`，可选 1 到 32。
- **从旧版升级**　在更新后的源码目录重新执行 `make auto-install` 并重启两个客户端。安装器会更新私有副本，保留原来的并发上限。原来用双槽的用户需要显式设置 `--slots 3` 才能扩到三槽。
- **会话轮转**　假设 Codex 连续提交了 8 条命令，所有空位都已占用。此时 Claude Code 提交第一条测试，可以先于 Codex 尚未启动的后续任务得到空位。只有一个会话时可以用满空位。同轮顺序不固定，已经运行的任务不会被抢占，也不保证每个会话用到同样多的 CPU 时间。
- **资源调节**　每次启动前检查可用核数、近期负载和内存压力。出现警告时收紧预算，内存严重不足时一次只放行一条，已有任务继续执行。符合条件的 Go 和 Cargo 子进程会获得 `GOMAXPROCS` 或 `CARGO_BUILD_JOBS`。已有并行参数、Cargo 项目配置等优先。Make、npm 等其他工具只参与命令排队。

`AK_AUTO_TRACE=1 go test ./...` 会显示放行原因、当前上限、让出空位的次数和额外设置的工作线程数。临时使用固定上限可运行 `AK_AUTO=fixed go test ./...`，仍会占槽，但不参加会话轮转，也不调整工具并发。`AK_AUTO=0` 完全绕过队列。[调度实现](../architecture/design.md#automatic-local-admission)

## 哪些命令会排队

| 常见命令 | 处理方式 |
| --- | --- |
| `make test`、`go build`、`go test`、`cargo check`、`cargo test` | 进入本地队列 |
| `npm test`、`npm run build`、`pnpm test`、`yarn build`、`bun test` | 进入本地队列 |
| `pytest`、`npx playwright test`、`cmake --build build`、`ctest`、`ninja` | 进入本地队列 |
| `git status`、`npm install`、`npm run dev`、`go env`、`make clean` | 直接执行 |
| `python -m pytest`、`./node_modules/.bin/playwright test`、内置工具或远程任务 | 不经过已安装的入口 |

[匹配规则](../../packages/cli/internal/autorun/match.go)只检查已经分开的参数。管道、重定向和引号仍由原来的 shell 处理。直接调用路径、别名、虚拟环境或客户端改写 `PATH` 都可能改变匹配结果。常见的监听、帮助和交互模式会跳过。脚本内部行为无法仅凭名字判断，长时间监听的测试请主动跳过。一个受管构建再启动测试时，不会为子命令重复占位。

## 配置位置和撤销

- Codex 使用 Zsh 时，安装器在 `~/.zshenv` 和 `~/.zprofile` 添加带标记的条件块。只在检测到 Codex 会话时才把专用入口放到 `PATH` 前面。
- Codex 使用 Bash 时，用 `./bin/ak auto install --shell bash`。安装器在 [Codex 配置](https://developers.openai.com/codex/config-advanced/)的 `shell_environment_policy.set` 下设置 `BASH_ENV`。遇到已有的冲突设置或无法可靠编辑的 TOML 时会停止。默认读取 `~/.codex/config.toml`，也支持 `CODEX_HOME`。
- Claude Code 通过 [SessionStart](https://code.claude.com/docs/en/hooks#persist-environment-variables) 和 `CLAUDE_ENV_FILE` 给后续 shell 命令设定路径。安装器向 `~/.claude/settings.json` 或 `CLAUDE_CONFIG_DIR` 下的配置添加一条钩子，不修改审批和沙箱。禁用钩子的会话不会加载它。

临时跳过一次调度时，在命令前加 `AK_AUTO=0`。要卸载，请先等排队和运行中的任务结束，再从普通终端进入源码目录。

```sh
make auto-uninstall
```

卸载时保持安装时的 `HOME`、`CODEX_HOME` 和 `CLAUDE_CONFIG_DIR`。如果有任务正在等待或运行，命令会报忙，等任务结束后可安全重试。卸载后重启两个客户端，让已经打开的会话清除旧的路径缓存。

- **保留用户配置。** 只移除本次安装添加的 Zsh 配置块、Codex Bash 设置和 Claude Code 启动钩子。用户原有的空文件、其他钩子、审批和沙箱规则，以及安装后新增的设置都会保留。
- **清理本次安装。** 删除私有客户端、命令入口、Bash 启动脚本、槽位文件、会话锁文件和启用清单。只在确认是安装器创建且已经空置时，才清理配置文件和目录。源码目录和独立安装的 Ripsaw 不受影响。
- **处理冲突。** 如果受管文件被替换、链接到其他文件或被手工改写，先检查报错指出的路径。解决冲突后重新卸载，避免直接删除整个配置目录。

旧版卸载后如果只剩私有程序和入口，可用新版再次卸载。旧版没有记录哪些空配置文件或 JSON 容器在安装前就存在，所以会保留归属不明的空项。

## 验证范围

[托管客户端回放](https://github.com/xxwtiancai/AgentKernel/actions/runs/52450696000)同时运行两个真实 CLI。macOS 上的 Codex 0.180.0 与 Claude Code 2.1.150 通过 Bash 启动文件接入。Linux 上的 Gemini CLI 0.74.1 与 Claude Code 通过私有入口绝对路径接入。[测试程序](../../tests/integration/client_replay.py)用固定模型回复要求每个客户端执行一个 Make 目标，先占住唯一的执行槽，等两个任务都进入队列后释放。验证两个会话标识不同、每个目标恰好执行一次、卸载后清理干净。没有调用真实模型账号。OpenCode、Copilot 和 Cursor CLI 目前只用替身程序验证接入流程，尚未实际运行 Orca。

[Linux 和 macOS 真实项目对照](../benchmarks/auto-performance.zh-CN.md)比较了不安装、旧版和新版。混合负载一节同时列出后来会话完成一条测试需要多久、整批任务何时结束、峰值内存如何变化。实验在 GitHub Actions 上使用会话环境标记。

[首次接入测试](../../tests/integration/test_onboarding.py)在 GitHub 托管的 Linux 和 macOS 临时用户目录中，用模拟会话标识加载实际生成的 Zsh、Bash 和 Claude Code 启动配置，运行 Make 检查，再核对卸载后原有文件是否恢复。[安装包测试](../../scripts/smoke.py)也会在解压目录里运行检查。这两项测试都不需要模型账号。

此前在 macOS 上用 Codex CLI 0.180.0 和 Claude Code 2.1.150 做了双客户端验证。本地固定的模型回复只要求各自执行一次 `make test`。两个真实客户端的沙箱标记均保留，测试目标各运行约 3 秒。单槽时两次执行没有重叠，双槽时重叠约 3 秒。这个实验验证排队行为。首页 RC2 性能图针对另一套显式共享池实验。

## 可选的 Ripsaw 共享池

本地轮转按命令的启动次数分配机会。要按 CPU 用量记账、用具名锁或指定交互优先，请看[显式命令示例](usage.zh-CN.md)。

只有确认所有参与者与池的[权限完全一致](../../SECURITY.md#trust-boundary)时，才能把自动接入转到共享池。在独立终端启动 `./bin/ak serve` 后，可从已执行 `make setup` 的仓库目录启动一个可信客户端。

```sh
AK_RIPSAW="$PWD/bin/ripsaw" AK_AUTO=pool AK_TRUST_POOL=1 codex
```

该模式复用 `ak run`，使用可用的客户端会话号分组。检测到受限环境时拒绝转交。不要关闭沙箱来启用它，也不要全局设置这些变量。通过 `ak status` 查看共享池，通过 `ak auto status` 查看本地槽位。
