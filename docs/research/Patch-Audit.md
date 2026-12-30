# 调研附录 · 六个补丁的成本线索

2026-12-29 读取 GitHub PR 的逐文件补丁。案例按问题相关性选取，覆盖项目小修、框架集成和工具间数据交接。它们不是随机样本，三项来自 [600 条 Issue](Issue-Sample.md) 的关联 PR，另三项来自有针对性的检索。

每个文件按差异片段中以 `+` 开头的新增行计数，含注释和空行，不扣删除。源文件口径排除了测试、文档、版本说明、示例和生成文件，具体纳入路径列在下方。未合并补丁日后可能变化。代码量只用来找值得进一步读的实现，不能换算开发工时、节省行数或付费意愿。

| 补丁 | 读取状态 | 变更文件数 | 全部新增行 | 其中运行代码文件新增行 |
| --- | --- | ---: | ---: | ---: |
| [jztan/redmine-mcp-server #306](https://github.com/jztan/redmine-mcp-server/pull/306) | 已合并 | 15 | 1353 | 733 |
| [HKUDS/nanobot #7523](https://github.com/HKUDS/nanobot/pull/7523) | 已合并 | 10 | 125 | 38 |
| [vercel/ai #26859](https://github.com/vercel/ai/pull/26859) | 未合并，开放 | 4 | 377 | 100 |
| [browser-use/browser-use #6482](https://github.com/browser-use/browser-use/pull/6482) | 未合并，开放 | 7 | 93 | 16 |
| [NousResearch/hermes-agent #78090](https://github.com/NousResearch/hermes-agent/pull/78090) | 关闭，未合并 | 9 | 761 | 325 |
| [vercel/eve #6642](https://github.com/vercel/eve/pull/6642) | 已合并 | 41 | 1935 | 615 |

### [jztan/redmine-mcp-server #306](https://github.com/jztan/redmine-mcp-server/pull/306/files)

解决 HTTP 部署下上传附件缺少可靠通道的问题。上传凭据、接收、过期回收和完整性检查有通用部分。Redmine 工单和 Wiki 接口、权限模型仍属项目本身。

| 计入的源文件 | 新增行数 |
| --- | ---: |
| `src/redmine_mcp_server/_annotations.py` | 1 |
| `src/redmine_mcp_server/_http_routes.py` | 97 |
| `src/redmine_mcp_server/_upload_store.py` | 302 |
| `src/redmine_mcp_server/oauth_scopes.py` | 4 |
| `src/redmine_mcp_server/tools/files.py` | 262 |
| `src/redmine_mcp_server/tools/issues.py` | 52 |
| `src/redmine_mcp_server/tools/wiki.py` | 15 |

### [HKUDS/nanobot #7523](https://github.com/HKUDS/nanobot/pull/7523/files)

四个渠道共用唯一文件名写入函数。直接复用项目工具函数很合理。

| 计入的源文件 | 新增行数 |
| --- | ---: |
| `nanobot/channels/feishu/runtime.py` | 2 |
| `nanobot/channels/napcat/runtime.py` | 3 |
| `nanobot/channels/wecom/runtime.py` | 2 |
| `nanobot/channels/weixin/runtime.py` | 2 |
| `nanobot/utils/file_io.py` | 29 |

### [vercel/ai #26859](https://github.com/vercel/ai/pull/26859/files)

在消息重建时保留多模态内容块，适配器更了解自身类型。这类修复优先交给框架。

| 计入的源文件 | 新增行数 |
| --- | ---: |
| `packages/langchain/src/utils.ts` | 100 |

### [browser-use/browser-use #6482](https://github.com/browser-use/browser-use/pull/6482/files)

确认浏览器的文件系统是否与客户端相同，避免只靠文件路径和大小判断。浏览器连接信息属于项目本身。

| 计入的源文件 | 新增行数 |
| --- | ---: |
| `browser_use/browser/browser.py` | 3 |
| `browser_use/harness_cloud.py` | 3 |
| `browser_use/remote_upload.py` | 5 |
| `browser_use/repl/session.py` | 2 |
| `browser_use/repl/worker.py` | 3 |

### [NousResearch/hermes-agent #78090](https://github.com/NousResearch/hermes-agent/pull/78090/files)

记录前序结果并按参数引用，同时更改多个模型适配器。原项目后来提供写入文件的方案。未合并代码只反映一次开发尝试。

| 计入的源文件 | 新增行数 |
| --- | ---: |
| `agent/anthropic_message_convert.py` | 6 |
| `agent/bedrock_adapter.py` | 3 |
| `agent/chat_completion_helpers.py` | 2 |
| `agent/codex_responses_adapter.py` | 3 |
| `agent/gemini_native_adapter.py` | 12 |
| `agent/tool_executor.py` | 20 |
| `agent/tool_result_chaining.py` | 273 |
| `agent/transports/chat_completions.py` | 6 |

### [vercel/eve #6642](https://github.com/vercel/eve/pull/6642/files)

把大型工具结果移到沙箱，决定提供给模型的摘要、失败时如何回退以及何时清理。通用内核与平台集成工作都存在。

| 计入的源文件 | 新增行数 |
| --- | ---: |
| `packages/eve/src/execution/catalog/connection-entry.ts` | 9 |
| `packages/eve/src/execution/invoke-tool.ts` | 5 |
| `packages/eve/src/execution/tasks/model-step.ts` | 20 |
| `packages/eve/src/harness/coordination.ts` | 5 |
| `packages/eve/src/harness/execute-tool.ts` | 2 |
| `packages/eve/src/harness/step/prompt.ts` | 2 |
| `packages/eve/src/harness/tool-call-io.ts` | 26 |
| `packages/eve/src/harness/tool-model-output.ts` | 37 |
| `packages/eve/src/internal/authored-definition/connection.ts` | 23 |
| `packages/eve/src/internal/mcp/published-tools.ts` | 36 |
| `packages/eve/src/internal/mcp/streamable-http-server.ts` | 15 |
| `packages/eve/src/public/definitions/connections/tool-call.ts` | 12 |
| `packages/eve/src/public/tools/index.ts` | 2 |
| `packages/eve/src/runtime/types.ts` | 5 |
| `packages/eve/src/tools/definition.ts` | 24 |
| `packages/eve/src/tools/model-output.ts` | 38 |
| `packages/eve/src/tools/offload-content.ts` | 349 |
| `packages/eve/src/tools/workflow-definition.ts` | 5 |
