# AgentKernel 值得成为哪一种依赖？

**开源产品机会调研 · 2026 年 12 月 29 日**

## 建议

最值得先验证的是一个嵌入现有 Agent 应用的文件传递库。**模型选择文件和下一步操作，宿主程序把正确版本的原件交给工具。** 当模型需要看图或读文档时，再按模型支持的方式提供相应内容。

先从已有邮件、浏览器、文档处理等工具的应用切入。一个能把不同来源的附件交给多个工具的小机器人，就可能是合适的用户。一个有几千个会话、只生成文本的产品，则几乎没有理由安装。决定采用的是工具组合和文件跨越了几个环境，项目规模只能间接说明问题。

**此时值得做的是验证这项假设。** 已有开发者为相似问题写过补丁、维护临时文件服务或引入自定义回调。还没有外部维护者承诺采用 AgentKernel。项目不应因为名称里有 Kernel 就承担整个 Agent 运行时，更不宜把尚未证实的性能或兼容性写进首页。

## 1　领域里真正费力的事

在 [ICML 2026 的正式论文 Measuring Agents in Production](https://proceedings.mlr.press/v306/pan26a.html) 中，作者做了 20 个案例访谈，调查了来自 26 个领域的 86 位部署实践者。持续可靠地做对事情是首要挑战，68% 的系统在人工介入前最多执行 10 步。一个短流程就可能有很高的可靠性要求。

[LangChain 在 2026 年 11 月至 12 月收集的 1,106 份答卷](https://www.langchain.com/state-of-agent-engineering)显示，仅 12% 的受访者非常有信心及时发现线上质量退化。另一项[五个 Agent 框架的实证研究](https://arxiv.org/abs/2602.21806)分析了 5,669 份缺陷报告和 809 份功能请求，指出 API、配置、解析和序列化是重要问题来源。前两项调查有各自的招募偏差，后一项是预印本。它们能支持优先研究可靠性，不能指定哪一个包会有人装。

我从 6 个框架或 SDK 和 6 个应用或执行工具各取最近 50 条 Issue，截止创建日期为 2026 年 12 月 28 日。标题匹配文件或多媒体等词的有 26 条。逐项看问题描述后，5 条直接涉及文件身份、路径或类型在传递时改变，另有 3 条涉及显示或丢失。**其中多条适合直接在原项目修掉。** 这个探索性样本没有证明文件问题是出现最多的问题。各项目覆盖的天数差异很大，且包含机器人、审计结果和功能请求。[600 条样本索引、筛选规则与 26 条分类](Issue-Sample.md)

选择方向时，更看重开发者是否已经为此投入维护成本、独立包能否直接改变结果、接入时需不需要迁移框架，以及现成方案能否用差不多的代价做到同样的事。

## 2　八个候选方向的取舍

| 问题与证据 | 已经能用的开源方案 | 引入新依赖的理由有多强 |
| --- | --- | --- |
| **工具间传递原件**。邮件里的图片如何交给 OCR，远端浏览器如何拿到本地同一份文件？[Hermes](https://github.com/NousResearch/hermes-agent/issues/78061)、[Browser Use](https://github.com/browser-use/browser-use/issues/6480) | [Google ADK Artifacts](https://adk.dev/artifacts/)、[mcp_state](https://github.com/developmentseed/mcp-toolsets-runtime)、[ToolPipe](https://github.com/kunalkaul/toolpipe) | **优先验证**。多来源、多去向、跨环境的动态组合可能仍需大量适配。单一框架内部和固定流程通常已有更轻的做法。 |
| **中断后核对工具到底办成了什么**。[Google ADK](https://github.com/google/adk-python/issues/8894) 希望查询能重跑，下单须谨慎。[smolagents](https://github.com/huggingface/smolagents/issues/3566) 有并行工具部分成功、结果没写入历史的报告。 | [Cloudflare Think](https://github.com/cloudflare/agents/blob/main/docs/think/index.md#a-server-tool-a-restart-cut-off)、[agent-once](https://github.com/frogscooper/once)、[AgentBarrier](https://pypi.org/project/agentbarrier/) | **第二选择**。若能为常用业务工具提供现成结果查询，可优先服务有外部写操作的 Agent。若每个项目都要自写核对逻辑，通用库只剩很薄的一层。 |
| **把线上失败变成可重跑的测试**。[OpenAI SDK 的请求与维护者回应](https://github.com/openai/openai-agents-python/issues/4795#issuecomment-5548219249)、[Google ADK 的模拟工具诉求](https://github.com/google/adk-python/issues/4193) | [Attest](https://github.com/attest-framework/attest) 已支持记录、离线执行当前代码和断言工具调用与副作用。 | **第三选择**。痛点更广。可探索的是减少脱敏、构造真实业务状态和写正确断言的成本。只记录和播放旧回复，无法判断新结果是否正确。 |
| **Agent 反复调用工具，费用越跑越高**。[OpenCode 的研究任务](https://github.com/anomalyco/opencode/issues/64733)中每个子任务都能结束，父任务却一直派活。 | [Pydantic AI Detect Loops](https://github.com/pydantic/pydantic-ai/blob/main/docs/harness/detect-loops.md)、[Shekel](https://github.com/arieradle/shekel)、[LiteLLM 预算预留](https://docs.litellm.ai/docs/proxy/budget_reservation) | 单做次数限制、重复检测或预算统计，替代品很多。要证明能够减少无效开销，同时不误停正常轮询和长任务。 |
| **上下文过长、缓存失效**。[Anthropic 工程案例](https://www.anthropic.com/engineering/code-execution-with-mcp)说明中间数据反复经过模型的开销。[缓存研究](https://arxiv.org/abs/2610.34817)报告了 18 个上游修复。 | [Vercel Eve](https://github.com/vercel/eve/pull/6642)、[CacheSentry](https://github.com/PS4Emp/cachesentry)、[CacheLens](https://github.com/amitb-gpu/cachelens) | 值得作为产品指标。单做截断或缓存提示很容易被框架覆盖。压缩后还须核对缓存、重试、总费用和任务质量。 |
| **换模型后工具定义或消息格式失效**。[Pydantic AI 用户](https://github.com/pydantic/pydantic-ai/issues/4728)自行修复历史，[Vercel 用户](https://github.com/vercel/ai/issues/26641#issuecomment-7957561412)自行恢复图片内容块。 | [Pydantic AI 内建修复](https://pydantic.dev/docs/ai/core-concepts/message-history/)、[toolcompat](https://pypi.org/project/toolcompat/) | 接到正确的框架适配器里，往往所有用户都能受益。让每个下游应用再装一个兼容性包，理由较弱。 |
| **停止 Agent 后还有工作继续运行**。[Codex 的独立审查案例](https://github.com/openai/codex/issues/15379#issuecomment-6388032797)、[OpenHands 容器案例](https://github.com/OpenHands/OpenHands/issues/17732) | [Execa](https://github.com/sindresorhus/execa/blob/main/docs/termination.md)、[OpenSandbox 隔离会话](https://github.com/opensandbox-group/OpenSandbox/blob/main/docs/guides/isolation-sessions.md)、[AgentBox](https://github.com/TwillAI/agentbox-sdk) | 上轮建议有真实用户，但适用面集中在管理进程与沙箱的项目。对主要调用业务 API 的 Agent 帮助有限。 |
| **多个 Agent 把同一台机器拖慢**。[Claude Code 用户](https://github.com/anthropics/claude-code/issues/101193)确实自建了机器级信号量和钩子。 | [Hostslot](https://github.com/ryusenkei-inc/hostslot)、[Ripsaw](https://github.com/shreeve/ripsaw) | 多个本地重负载同时运行才容易体现收益。单个 Agent 和远端 API 应用通常不需要。暂停作为通用包的主线。 |

## 3　最值得验证的一件事

### 一张图片为什么要经过模型两遍？

一封邮件有两份同名发票。用户要 Agent 找出修订版，看清金额，把**修订版原件**附到报销草稿。邮件服务返回编码后的附件，OCR 服务接受文件上传，报销系统要求先拿到自己的文件编号。模型的任务是判断版本、读懂金额、选择下一步。把一长串编码字符抄到另一个工具里既昂贵又容易出错。

这条流程是组合出来的验证场景。以下是能分别查到的真实情况。

- **传输损坏，工具仍显示成功。** [Redmine MCP #305](https://github.com/jztan/redmine-mcp-server/issues/305) 中，一张 3,232 字节的 PNG 经过模型转写，4,312 个 Base64 字符只剩 4,280 个，服务器接收了损坏的附件。[已合并的 #306](https://github.com/jztan/redmine-mcp-server/pull/306) 增加上传凭据、独立传输和文件编号。这个历史案例已处理。
- **小规模用户为一张图片搭了一条通道。** [Hermes 使用者](https://github.com/NousResearch/hermes-agent/issues/78061#issuecomment-6566023888) 为邮件附件转 OCR 搭了 WebDAV 和一次性链接，也测试过按引用传参。相关 PR 没有合并。[后续关闭说明](https://github.com/NousResearch/hermes-agent/issues/78061#issuecomment-8189357054)给出另一种办法，将结果写到文件，再由代码提取并解码。这个方案对允许执行代码的项目已有吸引力。
- **框架内部也可能失去文件的身份。** [nanobot 飞书案例](https://github.com/HKUDS/nanobot/issues/7372)中，先后收到两份同名文件后，旧消息也读到了新内容。[修复已合并](https://github.com/HKUDS/nanobot/pull/7523)。[OpenAI SDK 的另一个案例](https://github.com/openai/openai-agents-python/issues/7052#issuecomment-8137451501)中，维护者建议关闭特定测试功能或自定义历史映射。这两件事都不必靠新依赖解决。
- **平台在自己做通用处理。** [Vercel Eve 的合并记录](https://github.com/vercel/eve/pull/6642)说明 MCP、OpenAPI 和自定义工具同样面临大结果问题。它提供按大小写入沙箱、给模型摘要、写失败时回退的机制。这证明有维护成本，也说明平台很可能自己做。
- **现有框架能接入，开发者仍需写衔接代码。** [Google ADK 官方多模态教程](https://codelabs.developers.google.com/adk-multimodal-tool-part-2?hl=en)展示了如何用回调替换输入引用、处理工具返回值。[MCP 文件工作组](https://blog.modelcontextprotocol.io/posts/exploring-file-uploads-and-downloads-in-mcp/)也在研究各项目反复实现的文件上传下载。

### 读补丁比数工单更有用

六项修复或尝试中，Browser Use 变更的运行代码文件只新增 16 行，nanobot 为 38 行，Vercel AI 的消息适配为 100 行。Hermes 的引用传递尝试为 325 行，Vercel Eve 为 615 行，Redmine 为 733 行。后面三项才值得进一步拆解，但其中包含适配器、权限和产品逻辑，不能把这些行数算成使用新包能省掉的代码。[六个补丁的逐文件统计、读取状态和口径](Patch-Audit.md)

**可复用的部分**是给一份原件稳定的身份，保留版本和类型，按接收工具的要求提供字节、临时文件或上传结果，记录交接结果，到期释放资源。

**业务项目仍要决定**谁可以把什么文件交给哪个工具，哪些字段可以展示给模型，何时需要用户同意。接收端没有可验证的回执时，只能报告已经发送，不能宣称对端存储的副本与原件一致。

## 4　直接对手比想象中多

| 现成路径 | 它已覆盖的部分 | 还值得比较什么 |
| --- | --- | --- |
| 普通函数、临时目录或对象存储 | 固定的邮件到 OCR 流程只需一次下载、一次读取和一次上传。业务方掌握所有身份与权限。 | 它是最重要的对照。新增第三个来源时，项目中究竟多了多少重复处理？ |
| [ADK Artifacts](https://adk.dev/artifacts/) 与 [LangChain ToolMessage.artifact](https://docs.langchain.com/oss/python/langchain/messages) | ADK 管理带版本的二进制产物，LangChain 可把应用要用的数据和给模型看的内容分开。 | 用框架自带能力加简单回调，能否已经满足绝大多数目标场景？ |
| [mcp-toolsets-runtime](https://github.com/developmentseed/mcp-toolsets-runtime#readme)、[ToolPipe](https://github.com/kunalkaul/toolpipe#limitations)、[Toolaria](https://github.com/Sahil-SS9/Toolaria) | 已有第三方工具结果引用、按需读取和来源记录。ToolPipe 文档把虚拟化范围限定在文本和 JSON，Toolaria 聚焦 Hermes。 | 首先试用最接近的 mcp_state。核查跨 MCP、普通函数和 HTTP 上传时是否还需要自己保存文件、转换格式、实施会话隔离。缺少说明不等于缺少功能。 |
| [mcp-upload](https://pypi.org/project/mcp-upload/) 与 [mcp-file-bridge](https://github.com/stevessr/mcp-file-bridge) | 前者可在服务端增加上传能力，后者利用兼容宿主的文件参数传输。 | 用户只能修改自己的应用时，能否仍然接入已有的两端？ |
| [MCP 文件传输草案](https://github.com/modelcontextprotocol/experimental-ext-file-uploads/blob/main/specification/draft/file-uploads.md)和[服务端互传提案](https://github.com/modelcontextprotocol/experimental-ext-file-uploads/pull/11) | 截至调研日，后者仍为开放 PR。它允许支持该能力的服务端直接获取另一端提供的文件。 | 跟随标准。待标准与框架普及后，剩下的价值应来自已有系统之间的适配与验证。若已足够，优先贡献上游。 |

**我没有找到证据支持“首个实现工具间引用传递”的说法。** 最有希望的差异是仅在应用端接入，让原本不能互相读取文件的工具在各自已有权限下复用原件。前提是来源能导出数据、接收端有合法输入接口、宿主能控制工具调用。缺任一项，包也无法凭空建立通道。

## 5　别人为什么会装，为什么会留下

**小项目的安装时刻**是第一次发现“这个工具拿到的文件，下一个工具用不了”。例如邮件和聊天附件都可能送给 OCR、归档或文档转换。开发者应该能在一处登记工具接受的文件类型，用项目内的临时目录完成第一个例子。若还得配服务器、部署代理、迁移框架或修改用户的 Shell，安装的理由会迅速消失。

**大项目的安装时刻**是第二个团队又在实现文件上传、跨任务转交、过期和失败重试。平台应该能继续用自己的对象存储和身份系统，保留模型、工具和审计方式。引用必须和用户、任务、版本及允许的去向关联，不能只凭拿到一个编号就获得文件访问权。已写入外部系统的文件也不能靠清理临时文件自动撤销。

**留下来的理由**是下次接新工具只写新工具的适配，旧的组合继续通过测试。模型有需要时看到受支持的图像、页面或结构化预览。模型无需理解内容的转交步骤，不让原件混入提示词或普通日志。用户可以对照原件查出最终用了哪个版本。

这也解释了为什么通用对象存储客户端不一定够用。对象存储可以保存内容，应用仍要决定模型看到什么、不同工具接受什么、哪个用户批准了哪份文件去往哪里。若框架本身已统一处理这些问题，继续使用原框架即可。

## 6　怎样用最少的工作推翻这个判断

### 第一步　先用现成方案解决同一个实例

选一个允许宿主接管工具调用的小应用和一个已有沙箱或对象存储的平台。先比较手写函数、框架原生文件能力、mcp_state，按场景加入原生 MCP 文件传输。只在共同缺口出现后尝试独立包。以下为建议的验收，不代表已完成测试。

| 需要重现的流程 | 必须观察的结果 |
| --- | --- |
| 邮件和聊天中各有一份同名图片，选择其中一份交给 OCR，再附到工单草稿。 | 明确指定正确文件时，程序交付的字节与原件一致。模型选择错误和程序传错文件分别计数。 |
| 远端浏览器已有同路径、同大小、内容不同的文件。 | 接收的是指定版本。无法确认身份时拒绝猜测。 |
| 文件跨会话、已过期或目标工具未获授权。 | 不发生传输，给出可理解的失败原因，不自动把原件塞回提示词。 |
| 传输已开始但回执丢失。 | 明确结果未知。能查询时根据下游记录核对，不能查询时不自动重复创建附件。 |
| 接着增加一个网盘来源和一个现有 HTTP 接收端。 | 记录须改动的旧工具数量、手写转换代码、测试代码与接入时间，检验复用是否成立。 |

记录整条任务是否完成、交付内容是否正确、输入和输出 token、缓存读取量、总耗时、实际费用、维护者必须编写的代码和部署项。要区分模型必须读取的图像和无需读取的原件。只统计少发了多少字符没有说服力。

### 第二步　看外部项目的行为

建议把以下条件当作继续投入的门槛，不能拿仓库星数代替。

1. **能省事。** 同一次对照中，小应用和平台都能删除一段原本需要长期维护的通用处理。新来源接入时无需重写已支持的接收端。
2. **能信任。** 预设用例里不允许静默传错内容、跨用户读写或把未知状态报成成功。若接收端无法给出确认，状态必须体现这一点。
3. **有人留下。** 至少一位独立小项目维护者和一位平台维护者愿意在自己的仓库保留依赖，并在第二次接入或版本升级时继续使用。这是建议搜集的证据，当前没有取得。

如果手写简短回调或 mcp_state 已经同等可靠且更简单，结束独立包方向。若只剩一个适配器缺失，优先把它贡献给相关框架。若这类失败主要由模型选错文件引起，转向文件预览和选择准确性研究，不能把模型判断失误归因于传输层。

## 7　另外两条值得保留的路线

**工具中断后的结果核对。** 核心是让下一轮 Agent 知道上一轮到底办成了什么。一个小应用可能遇到[重复写入的用户报告](https://community.n8n.io/t/ai-agent-tool-v3-chamando-tools-em-duplicidade-apos-atualizacao-n8n/258534)，框架则要处理[超时与重试重叠](https://github.com/langchain-ai/langgraph/issues/10233)。最好的演示是“订单已创建但回复丢失，重启后找回原订单”。[Hermes 的计算器测试](https://github.com/NousResearch/hermes-agent/issues/139891)说明相同参数也可能代表用户有意重复操作。若只有函数参数，缺少业务操作标识、回执或可查询状态，就无法可靠判定。应先选一个可核对的业务生态，避免承诺通用的恰好一次执行。

**真实故障的回归测试。** 一个聊天机器人可以用一条失败记录创建测试，大型平台则需要在升级框架和切换模型时持续回归。最有用的演示是“原始记录里发生了错误写入，旧代码重现，新代码通过，全程未调用真实写接口”。[Anthropic 的评测复盘](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)展示了视频编辑等场景的真实做法。[Attest](https://github.com/attest-framework/attest) 已覆盖记录、回放、断言和 CI。独立包若能让维护者少写状态模拟和敏感数据处理代码，才有进一步验证的理由。

---

**证据边界**　本调研基于论文、公开调查、官方文档、开发者报告和六份 PR 差异。未运行第三方软件，未在本地或云端跑基准，未联系维护者。公开报告、项目自述和作者测试都不等于本次独立复现。仓库源码与公开定位未变更。
