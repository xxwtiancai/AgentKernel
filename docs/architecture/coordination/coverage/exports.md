# U03 · 包子路径、命令和重导出

[核查总账](README.md) · [固定版本](sources.md) · [运行端与框架](routes-frameworks.md) · [入口反查](reverse.md)

2026-12-30 只读核对。58 个主仓里有 54 个在本次文件集内含 `package.json`。从包声明找到的路径还需要核对入口文件、重导出、实际处理器与权限。**有些可以导入的函数始终拒绝执行。** 下面的反例追加在原编号下。没有安装包、启动网关、执行工具或进行发行验证。

## 五个容易误判的出口

| 项目与源码链 | 必验的正反例 | 归属 |
|---|---|---|
| P46 Relay [SDK 清单](https://github.com/AgentWorkforce/relay/blob/0e36929037ae563c2dac2817b952903bbeb248e8/packages/sdk/package.json#L10-L36) 的根和 `./delivery` 最终都可达 [delivery](https://github.com/AgentWorkforce/relay/blob/0e36929037ae563c2dac2817b952903bbeb248e8/packages/sdk/src/index.ts#L1-L8) 的[重导出](https://github.com/AgentWorkforce/relay/blob/0e36929037ae563c2dac2817b952903bbeb248e8/packages/sdk/src/delivery/index.ts#L1-L3)。[DeliveryRunner.start](https://github.com/AgentWorkforce/relay/blob/0e36929037ae563c2dac2817b952903bbeb248e8/packages/sdk/src/delivery/runner.ts#L27-L45) 检查服务端投递能力，重复调用同一实例返回已有 Promise | 从两个入口识别同一职责。已启用时同一实例重复启动不能产生两个消费循环。缺 serverDeliveryState 时拒绝，不能靠创建另一实例绕开。按 P46.U01 单独查消息确认与已读 | M10.1、M05.4，G3 |
| P47 Agentproto 的 [./tool-surface 与 ./tool-surface.json](https://github.com/agentproto/ts/blob/df431a704c683de926b3dd8f7cb085b2a84e9b3c/packages/runtime/package.json#L29-L40) 分开。[构建入口](https://github.com/agentproto/ts/blob/df431a704c683de926b3dd8f7cb085b2a84e9b3c/packages/runtime/tsup.config.ts#L65-L70) 指向 [bootToolSurface](https://github.com/agentproto/ts/blob/df431a704c683de926b3dd8f7cb085b2a84e9b3c/packages/runtime/src/tools/tool-surface.ts#L124-L154)，会改变进程环境、创建临时目录并启动网关。[生成器](https://github.com/agentproto/ts/blob/df431a704c683de926b3dd8f7cb085b2a84e9b3c/packages/runtime/scripts/gen-tool-surface.mjs#L1-L27) 将工具表作为文件交付 | 观察直接读已发布的 JSON。不得为取目录额外启动网关。按 P47.U01 分测工具被发现与调用后被拒，不能根据 profile 名称推出继承禁令已生效 | M10.1、M17.5，G5 |
| P57 Mastra 的 [hooks/shared](https://github.com/mastra-ai/mastra/blob/9801c3edbf9c9b36b098e771561280862919a988/client-sdks/react/package.json#L49-L59) 被显式遮蔽，即使另有通配符。另一包 [./client](https://github.com/mastra-ai/mastra/blob/9801c3edbf9c9b36b098e771561280862919a988/deployers/sandbox/package.json#L12-L34) 在 browser 条件下为 null，而 import 和 require 有各自目标 | 按条件和访问路径分别测试。可解析的 Node 入口不代表浏览器可用。禁止靠直接访问内部文件绕过明确禁用的路径。另测两个 [文档服务](https://github.com/mastra-ai/mastra/blob/9801c3edbf9c9b36b098e771561280862919a988/packages/mcp-docs-server/package.json#L1-L9)和[注册服务](https://github.com/mastra-ai/mastra/blob/9801c3edbf9c9b36b098e771561280862919a988/packages/mcp-registry-registry/package.json#L1-L9)的命令名，不能把包的作用域前缀当作命令的一部分 | M20.1，G7 |
| P58 Pi Durable 的 [./tool-search 和 ./tools](https://github.com/earendil-works/pi/blob/c5896f350e5751bf2a9f95f9b4a4379379635393/packages/durable/package.json#L33-L44) 是独立路径。[发现入口](https://github.com/earendil-works/pi/blob/c5896f350e5751bf2a9f95f9b4a4379379635393/packages/durable/src/tool-search/index.ts#L1-L7) 的[工具搜索](https://github.com/earendil-works/pi/blob/c5896f350e5751bf2a9f95f9b4a4379379635393/packages/durable/src/tool-search/tool-search.ts#L29-L62)命中后可返回 addTools。[编程工具](https://github.com/earendil-works/pi/blob/c5896f350e5751bf2a9f95f9b4a4379379635393/packages/durable/src/tools/index.ts#L28-L35)需显式安装 | 观察禁止二次搜索。正常搜索命中后核对下一轮可见集，未命中不增加工具。声明可导入不得当成已启用。P58.E02 继续验证模型可见与嵌套调用者权限 | M17.2、M20.1，G5 与 G7 |
| P60 OMC 的 [根与 ./team、四个命令名](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/f9a1e580ad6085ad5171edb34e7748930c2be923/package.json#L8-L22)分别登记。[根入口](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/f9a1e580ad6085ad5171edb34e7748930c2be923/src/index.ts#L87-L107)重导出检查点和恢复客户端。团队子路径还导出[旧生命周期](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/f9a1e580ad6085ad5171edb34e7748930c2be923/src/team/index.ts#L111-L123)和[操作表](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/f9a1e580ad6085ad5171edb34e7748930c2be923/src/team/index.ts#L141-L155) | [旧 startTeam](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/f9a1e580ad6085ad5171edb34e7748930c2be923/src/team/runtime.ts#L118-L130)拒绝启动。[shutdownTeam](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/f9a1e580ad6085ad5171edb34e7748930c2be923/src/team/runtime.ts#L218-L252) 无实例号返回 false，身份齐全才可委托 v2。旧 [resumeTeam](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/f9a1e580ad6085ad5171edb34e7748930c2be923/src/team/runtime.ts#L254-L276)只为只读消费者恢复视图。不得计作重新取得执行权。P60.U01 和 P60.E02 保留原测试 | M09.5、M20.1，G7 |

## P47 发行目录的独立证据

[逐工具与 profile 矩阵](agentproto-tools.tsv)按原始目录中的数组位置定位。[包清单条件树](../evidence/packages.tsv.gz)另有本地复核副本，见 `.local/checks/agentkernel-g0-02/packages-audit.tsv`。

[官方版本元数据](https://registry.npmjs.org/@agentproto%2Fruntime/8.0.0)与[8.0.0 归档](https://registry.npmjs.org/@agentproto/runtime/-/runtime-8.0.0.tgz)的 SHA-512 完整性值相符。只读取包内 `package/dist/tool-surface.json`，其 SHA-256 为 `8b0d2228b4a1d5ad1aa7366c8047db061ebbd94c344632f7283c2992d90a6274`。元数据没有给出 gitHead，不将此发行物等同于源码主提交。构建时可以连入可选工具族，不能据此证明当前账号拥有这些权限。

按 `tools[].name` 去重共 411 个名称。对每个工具的 `profiles` 逐项取成员集合，得到 admin 102、antigravity 32、apps 42、core 46、delegate 3、full 409、orchestrator 26、sudo 3。集合重叠，不可相加。delegate 为 `approval_get`、`approval_wait`、`tool_help`。sudo 为 `sudo_request`、`sudo_status`、`tool_help`。full 恰好不含前两项 sudo 专属名称。M10.1、M17.5 在 G5 需验证这八类的真实发现与执行差异，尤其检查仅可看审批的主体不能消费审批，目录变化后不能沿用已撤销权限。

## 逐仓统计与复核口径

1. 按固定仓、提交、相对路径取 2,119 份文件，含私有包、示例和测试夹具。P57 有一份[故意无效的测试样本](https://github.com/mastra-ai/mastra/blob/9801c3edbf9c9b36b098e771561280862919a988/packages/_internals/find-workspaces/src/__fixtures__/yarn-npm-with-invalid-package-json/package.json#L1)内容为布尔值，剩余 2,118 份是对象。仅公开材料的 5 个项目不在这张表内。
2. 按 [Node 子路径及条件规则](https://nodejs.org/api/packages.html#conditional-exports)先分离外部请求名，再按原顺序递归展开条件与数组。字符串形式只记根路径。这批资料没有将纯条件对象直接放在 exports 顶层的样本，不能把该潜在误差说成已发生。条件名、类型目标和默认目标都不另算调用入口。通配路径保留原模式，null 分支按禁止记录。无 exports 的包仍可能由 main 或默认文件进入。
3. 按 [npm 命令映射](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#bin)分别记键与目标。字符串形式按包名的末段登记，P57 两项为 `mcp-docs-server` 与 `mcp-registry-registry`。相同目标有多个别名时逐名检验参数和授权，不重复计算实现。以构建清单核对 dist 和源码的关系，找不到构建产物不能断定入口失效。
4. 下面的“文件”是完整文件数，“私有”仅计 private 为 true。“声明”是含 exports 的对象数。“键”含根、模式和禁用项。“模式”按含星号的键统计。“禁用”与“文本目标”按递归叶子计。“命令”按 bin 的名称计。同一键可以有多个目标。P01 有 463 份文件、1,245 个键来自随仓参考目录，不能算作 T3 自身的能力。

| 项目 | 文件 | 私有 | 声明 | 键 | 模式 | 禁用 | 文本目标 | 命令 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| [P01](../../../roadmap/agentkernel-v2-projects.md#p01) | 528 | 441 | 153 | 2097 | 201 | 154 | 2554 | 15 |
| [P02](../../../roadmap/agentkernel-v2-projects.md#p02) | 42 | 39 | 7 | 62 | 1 | 0 | 148 | 2 |
| [P03](../../../roadmap/agentkernel-v2-projects.md#p03) | 38 | 25 | 7 | 51 | 1 | 0 | 137 | 1 |
| [P04](../../../roadmap/agentkernel-v2-projects.md#p04) | 6 | 5 | 2 | 5 | 3 | 0 | 5 | 2 |
| [P05](../../../roadmap/agentkernel-v2-projects.md#p05) | 60 | 58 | 28 | 390 | 16 | 0 | 725 | 2 |
| [P06](../../../roadmap/agentkernel-v2-projects.md#p06) | 26 | 24 | 3 | 7 | 1 | 0 | 14 | 3 |
| [P07](../../../roadmap/agentkernel-v2-projects.md#p07) | 15 | 10 | 2 | 5 | 0 | 0 | 21 | 4 |
| [P08](../../../roadmap/agentkernel-v2-projects.md#p08) | 11 | 3 | 3 | 6 | 0 | 0 | 13 | 0 |
| [P09](../../../roadmap/agentkernel-v2-projects.md#p09) | 5 | 1 | 1 | 2 | 0 | 0 | 3 | 3 |
| [P10](../../../roadmap/agentkernel-v2-projects.md#p10) | 5 | 3 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P11](../../../roadmap/agentkernel-v2-projects.md#p11) | 8 | 5 | 2 | 30 | 0 | 0 | 31 | 1 |
| [P12](../../../roadmap/agentkernel-v2-projects.md#p12) | 3 | 2 | 1 | 2 | 0 | 0 | 3 | 1 |
| [P13](../../../roadmap/agentkernel-v2-projects.md#p13) | 10 | 8 | 5 | 11 | 2 | 0 | 11 | 1 |
| [P14](../../../roadmap/agentkernel-v2-projects.md#p14) | 3 | 3 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P15](../../../roadmap/agentkernel-v2-projects.md#p15) | 6 | 5 | 3 | 3 | 0 | 0 | 3 | 1 |
| [P16](../../../roadmap/agentkernel-v2-projects.md#p16) | 12 | 5 | 7 | 131 | 0 | 0 | 355 | 0 |
| [P17](../../../roadmap/agentkernel-v2-projects.md#p17) | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P18](../../../roadmap/agentkernel-v2-projects.md#p18) | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P19](../../../roadmap/agentkernel-v2-projects.md#p19) | 9 | 6 | 4 | 9 | 0 | 0 | 21 | 3 |
| [P20](../../../roadmap/agentkernel-v2-projects.md#p20) | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 3 |
| [P21](../../../roadmap/agentkernel-v2-projects.md#p21) | 3 | 2 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P22](../../../roadmap/agentkernel-v2-projects.md#p22) | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P23](../../../roadmap/agentkernel-v2-projects.md#p23) | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P24](../../../roadmap/agentkernel-v2-projects.md#p24) | 2 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P25](../../../roadmap/agentkernel-v2-projects.md#p25) | 140 | 33 | 0 | 0 | 0 | 0 | 0 | 1 |
| [P26](../../../roadmap/agentkernel-v2-projects.md#p26) | 31 | 16 | 9 | 40 | 0 | 0 | 71 | 1 |
| [P27](../../../roadmap/agentkernel-v2-projects.md#p27) | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| [P30](../../../roadmap/agentkernel-v2-projects.md#p30) | 5 | 5 | 1 | 3 | 0 | 0 | 6 | 0 |
| [P31](../../../roadmap/agentkernel-v2-projects.md#p31) | 17 | 10 | 2 | 3 | 0 | 0 | 6 | 1 |
| [P32](../../../roadmap/agentkernel-v2-projects.md#p32) | 2 | 1 | 0 | 0 | 0 | 0 | 0 | 1 |
| [P33](../../../roadmap/agentkernel-v2-projects.md#p33) | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P34](../../../roadmap/agentkernel-v2-projects.md#p34) | 7 | 6 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P36](../../../roadmap/agentkernel-v2-projects.md#p36) | 4 | 1 | 1 | 1 | 0 | 0 | 2 | 2 |
| [P37](../../../roadmap/agentkernel-v2-projects.md#p37) | 42 | 19 | 29 | 315 | 18 | 1 | 315 | 3 |
| [P38](../../../roadmap/agentkernel-v2-projects.md#p38) | 12 | 1 | 1 | 1 | 0 | 0 | 2 | 3 |
| [P39](../../../roadmap/agentkernel-v2-projects.md#p39) | 12 | 4 | 2 | 2 | 0 | 0 | 4 | 6 |
| [P40](../../../roadmap/agentkernel-v2-projects.md#p40) | 5 | 1 | 1 | 6 | 0 | 0 | 18 | 0 |
| [P41](../../../roadmap/agentkernel-v2-projects.md#p41) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P42](../../../roadmap/agentkernel-v2-projects.md#p42) | 52 | 17 | 42 | 116 | 4 | 0 | 136 | 15 |
| [P43](../../../roadmap/agentkernel-v2-projects.md#p43) | 233 | 100 | 31 | 642 | 0 | 0 | 1199 | 1 |
| [P44](../../../roadmap/agentkernel-v2-projects.md#p44) | 13 | 13 | 2 | 38 | 0 | 0 | 42 | 0 |
| [P45](../../../roadmap/agentkernel-v2-projects.md#p45) | 3 | 3 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P46](../../../roadmap/agentkernel-v2-projects.md#p46) | 16 | 2 | 11 | 57 | 0 | 0 | 161 | 5 |
| [P47](../../../roadmap/agentkernel-v2-projects.md#p47) | 203 | 13 | 187 | 666 | 1 | 0 | 1556 | 20 |
| [P48](../../../roadmap/agentkernel-v2-projects.md#p48) | 1 | 0 | 1 | 1 | 0 | 0 | 2 | 1 |
| [P50](../../../roadmap/agentkernel-v2-projects.md#p50) | 60 | 34 | 12 | 30 | 0 | 0 | 58 | 3 |
| [P51](../../../roadmap/agentkernel-v2-projects.md#p51) | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| [P52](../../../roadmap/agentkernel-v2-projects.md#p52) | 4 | 2 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P53](../../../roadmap/agentkernel-v2-projects.md#p53) | 4 | 4 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P54](../../../roadmap/agentkernel-v2-projects.md#p54) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P55](../../../roadmap/agentkernel-v2-projects.md#p55) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P56](../../../roadmap/agentkernel-v2-projects.md#p56) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P57](../../../roadmap/agentkernel-v2-projects.md#p57) | 367 | 154 | 197 | 583 | 20 | 2 | 1679 | 9 |
| [P58](../../../roadmap/agentkernel-v2-projects.md#p58) | 76 | 63 | 13 | 98 | 7 | 0 | 287 | 3 |
| [P60](../../../roadmap/agentkernel-v2-projects.md#p60) | 3 | 1 | 1 | 2 | 0 | 0 | 4 | 4 |
| [P61](../../../roadmap/agentkernel-v2-projects.md#p61) | 2 | 2 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P62](../../../roadmap/agentkernel-v2-projects.md#p62) | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| [P63](../../../roadmap/agentkernel-v2-projects.md#p63) | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| 合计 | 2119 | 1157 | 771 | 5415 | 275 | 157 | 9592 | 123 |

其中 95 份声明未列出根路径。上述统计可核对声明结构，不证明所有导出最终都能解析。重导出与处理器链只对上述命名分支逐项追踪。模式匹配、未提交构建文件、条件解析器、其他语言绑定、动态注册及部署权限仍要分别核实，U03 不能据此记零遗漏。
