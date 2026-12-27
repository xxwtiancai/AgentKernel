# 用两个终端试用 AgentKernel

[English](usage.md) · [中文首页](../README.zh-CN.md) · [命令参考](operations.md)

**平时用 Codex 或 Claude Code？** 完成 `make setup` 后，按[自动接入指南](agents.zh-CN.md)配置一次，支持的构建和测试就会自动排队。下文演示可选的共享池和手动提交方式。

假设你有两个编程 Agent。一个在跑测试，另一个在做代码审查。每个工具只知道自己的并发数，两个会话可能同时把机器占满。AgentKernel 让它们先向同一个本地进程申请运行机会。命令启动后，输出和退出码仍回到发起命令的终端。

**从一条命令开始。** 例如原来运行 `go test ./...`，接入后运行 `ak run --trust-pool --session tests --group-by session -- go test ./...`。前半段选择调度方式，`--` 后面仍是原命令。下面会先在临时池里试，再换到你自己的仓库。

> [!IMPORTANT]
> 池会替你启动进程。只有在池和所有调用方的文件、网络、审批与沙箱权限一致时，才可以用 `--trust-pool`。即使是同一个系统用户，也要检查这些权限。受限的 Agent 应继续用它原本获准的执行方式。[权限说明](../SECURITY.md#trust-boundary)

## 1. 构建并观察一次排队

在 macOS 或 Linux 上准备 Go 1.24+、Python 3.9+、Git 和 Make。macOS 还需要 Xcode 命令行工具。第一次构建需要下载依赖。已有源码的用户可以从仓库根目录的 `make setup` 开始。

```sh
git clone https://github.com/xxwtiancai/AgentKernel.git
cd AgentKernel
make setup
./examples/lock-demo
```

`make setup` 把客户端 `ak`、原版 `ripsaw` 和优化池 `ak-pool` 放进 `bin/`。它不会修改你的 shell 配置。演示运行真实的写入和读取命令，输出如下。

```text
build   acquired  target
check   waiting   target
build   released  target
check   acquired  target
check   output    ready
```

第二行说明检查已经提交，但还不能读文件。第三行写入方释放锁，最后读取方拿到了完整结果。演示会关闭自己的临时池。接下来启动一个能接收你自己命令的池。

## 2. 让两个终端连接同一个池

**终端 A**　留在可信的 AgentKernel 仓库根目录。下面命令为这次练习创建一个私有目录，避开机器上已有的服务。

```sh
export PATH="$PWD/bin:$PATH"
export RIPSAW_HOME="$(mktemp -d /tmp/ak-guide.XXXXXX)"
echo "export RIPSAW_HOME=$RIPSAW_HOME"
ak serve --ak-interactive=true
```

把打印出的整行 `export RIPSAW_HOME=...` 复制下来。服务在前台运行，终端没有新提示符是正常的。保留这个窗口。

**终端 B**　也进入 AgentKernel 仓库根目录，先粘贴刚才复制的那一行，然后执行下面两条命令。不要在 B 中再次执行 `mktemp`，两个目录会产生两个互不协调的池。

```sh
export PATH="$PWD/bin:$PATH"
ak doctor --json
```

检查 `pool.running` 为 `true`、`pool.pool_version` 为 `akpool-v1`、`pool.ak_interactive` 为 `true`。以后每多接入一个终端，都要确认 `pool.pool_id`、`pid` 和 `pool_started_ms` 一致。只看到 `ready: true` 不能说明已经连上优化池。

## 3. 让全量测试和短检查共用队列

在终端 B 的 AgentKernel 仓库中执行。这里用后台进程模拟测试会话，让同一个窗口也能提交审查请求。

```sh
ak run --trust-pool --session tests --group-by session -- go test -count=1 ./... </dev/null &
tests_pid=$!
ak run --trust-pool --session review --group-by session --interactive -- git status --short --branch
wait "$tests_pid"
```

你会看到 Git 分支和 Go 测试结果，输出顺序可能不同。机器有空闲执行槽时，两条命令可以同时跑。想稳定看到排队，请用第 1 步的锁演示。

- `tests` 和 `review` 分别代表两个会话。一个会话派出的子任务沿用同一个名字。仅设置 `--session` 时仍按项目分组，需要 `--group-by session` 才会在项目内按会话计算用量。
- `--interactive` 只给你正在等待的短检查。它不会抢占运行中的任务。两类任务持续排队时，优先一次后会给普通任务机会。
- 如果只想看执行计划，运行下面的命令。`managed: true` 表示计划进入调度池。Git 显示 `unknown` 或 `unsupported_command`，表示保留原参数，不对它做 Cargo、Playwright 那样的并发参数调整。

```sh
ak run --dry-run --session review --group-by session -- git diff --check
```

## 4. 换到你的项目或 Agent

终端 B 的 `PATH` 已经包含客户端的绝对目录。现在可以用 `cd` 进入自己的 Git 仓库。下面的函数只影响当前 shell，原样传递参数。

```sh
export AK_SESSION=review
run_agent_task() {
  ak run --trust-pool --group-by session -- "$@"
}
run_agent_task git status --short --branch
```

接下来把最后一行换成项目已有的命令，例如 `run_agent_task npm test` 或 `run_agent_task cargo check`。为另一个独立会话选择不同的 `AK_SESSION`。如果同一项目用了不同的 Git 工作树，给两个会话设相同的 `AK_PROJECT`，例如 `export AK_PROJECT=web-app`。

**接入编程 Agent**　如果你能控制启动器，就在它完成命令审批、选定工作目录之后，用下面的参数列表启动已批准的命令。把 `ak` 换成已构建客户端的绝对路径，并让启动器继承上面的 `RIPSAW_HOME`。父会话创建一次 `session_id`，子任务复用它。不要拼接 shell 字符串。

```python
import subprocess

def run_approved(ak, argv, cwd, session_id):
    return subprocess.run(
        [ak, "run", "--trust-pool", "--session", session_id,
         "--group-by", "session", "--", *argv],
        cwd=cwd, check=False,
    ).returncode
```

如果你只能给 Agent 写项目指令，可以要求它对指定测试显式使用完整的 `ak run` 命令，并核对实际执行记录。未启用自动接入时，普通的 `npm test` 会绕过队列。不要把需要终端交互的程序、长期运行的开发服务器或已经受管的子进程再包装一遍。[更多接入示例](../examples/launchers.md)

## 5. 保护同一份构建产物

假设一个任务生成静态网站，另一个在检查生成的文件。给两边的命令都加上 `--lock web-dist`。先在终端 B 的临时目录练习，避免改动项目文件。

```sh
work="$(mktemp -d /tmp/ak-output.XXXXXX)"
cd "$work"
ak run --trust-pool --lock web-dist -- sh -c 'echo building && sleep 15 && echo ready > result.txt' </dev/null &
writer=$!
```

看到 `building` 后，在 15 秒内粘贴下面这组命令。`--id-file` 会把新请求的完整编号写进一个原本不存在的文件。

```sh
ak run --trust-pool --lock web-dist --id-file "$work/read.id" -- cat result.txt </dev/null &
reader=$!
sleep 1
ak status
wait "$writer"
wait "$reader"
ak why "$(cat "$work/read.id")"
```

写入仍在进行时，读取方可能显示 `waiting` 和 `label limit`。刚提交时状态也可能还没刷新。最后应读到 `ready`，完成记录通常显示 `succeeded` 和 `Exit 0`。如果记录还没写入，可以稍后再查一次 `ak why`。

锁名在同一个池内跨项目生效。锁只防止重叠，不保证谁先运行，也不保证构建成功。检查必须依赖构建成功时，用 `build && check` 这样的顺序执行。锁不能同时使用 `--group-by session` 或 `--interactive`。

## 6. 排查等待并结束练习

| 现象 | 下一步 |
| --- | --- |
| `ak status` 看不到任务 | 它可能已经结束。比对池标识，并用 `ak why` 加完整的 `ak_…` 请求号查记录。 |
| `waiting` 持续很久 | 用 `ak why` 区分正在等锁、CPU 还是执行槽。只有确认是自己的请求后，才用 `ak cancel` 加完整编号取消。 |
| `--interactive` 失败 | 检查是不是连到了原版池，以及启动优化池时有没有加 `--ak-interactive=true`。 |
| 客户端断线，结果未知 | 先检查进程和输出文件。缺少记录时不要自动重复提交。 |

在终端 B 确认 `runs` 为空、`other_runs` 为零，并且其他调用方都已停止提交。

```sh
ak status --json
```

只停止本次练习创建的池。终端 A 会回到提示符。

```sh
ripsaw stop
```

关闭练习终端即可撤销环境变量。临时目录留在 `/tmp`，方便查看记录。日常使用可以让所有调用方保持 `RIPSAW_HOME` 未设置，共用同一用户的默认池。切换现有服务前先看[运行与恢复说明](operations.md)。
