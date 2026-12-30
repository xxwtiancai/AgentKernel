# G0c · 固定来源与静态核查边界

[总账](README.md) · [原始 63 项与独立断言](../../../roadmap/agentkernel-v2-projects.md) · [补充证据 P04 至 P23](p04-p23.md) · [P24 至 P43](p24-p43.md) · [P44 至 P63](p44-p63.md)

**2026-12-30 的版本截面。** 选择上轮主仓抽查的固定版本，三家以本轮主对照为准。原始 342 条引用及当时判断不改写。本表记录本次实际筛查到哪里。链接包含完整提交。P19 两个仓库分开处理，主表的路径统计只算 Happy，协作深度另查 [Happy Agent](https://github.com/slopus/happy-agent/blob/4ac2e6871fba845cd81651ec96e747076af11f20/docs/agents-and-collaboration.md#L12-L42)。

本页是上一轮的筛查快照。G0-02 补查数据见[逐仓反查](reverse.md)和[固定目录索引](registry-audit.tsv)。本页“增补”只计 G0-01 的 X、E 项。

## 如何读表

- 对 58 个主仓按 Git 树取 647,678 个 blob 路径，遇截断按子树补齐。按下述文件条件读取 578,573 个文本文件。P28、P29、P35、P49、P59 按既有边界只用公开资料。另对其余 55 个主仓从旧清单定位到主提交的 259 个不同路径核对 Git 对象，G0c 新增 162 行引用另核文件和行号。相同路径不等于版本间行为不变。
- 十列依次为 D 文档标题、C 命令注册、S 导出或函数声明、U 交互处理、T 工具、K 配置、V 事件、B 存储、F 异常、Q 测试。数字是该类**候选文件数**。同文件多类可重叠，任一类别去重合计 57,714 个文件。最后一列仅为已人工定义的本次新增验收项，三家为 X，其余为 E，不把候选文件数计作验收分母。
- 筛查只定位入口。仓库自身的自动化文件可能误命中，宏生成、私有服务、运行时注入或别名也会漏掉。0 不表示上游没有该能力。只有[项目清单](../../../roadmap/agentkernel-v2-projects.md)和逐项证据页绑定了行为、条件和判据的条目才进入已定义集合。**无法据此证明所有入口已经分类。**

| 项目 | 主提交或公开资料 | 路径 | 文本 | D C S U T K V B F Q | 增补 |
|---|---|---:|---:|---|---:|
| [P01](../../../roadmap/agentkernel-v2-projects.md#p01) T3 Code | [d162d2b4](https://github.com/pingdotgg/t3code/tree/d162d2b47b5fcc405cb5aea78ade8af5dca27faf) | 41783 | 36141 | `92 3 938 89 33 202 141 68 144 351` | [12](t3code.md) |
| [P02](../../../roadmap/agentkernel-v2-projects.md#p02) Orca | [8a238481](https://github.com/stablyai/orca/tree/8a238481be32889e88b0c8c1abe4bb4049069fea) | 50979 | 50059 | `50 4 5535 283 76 339 358 104 1742 771` | [10](orca.md) |
| [P03](../../../roadmap/agentkernel-v2-projects.md#p03) Paseo | [45e16b0b](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c) | 10936 | 9985 | `49 2 239 14 15 55 52 2 127 423` | [10](paseo.md) |
| [P04](../../../roadmap/agentkernel-v2-projects.md#p04) Vibe Kanban | [09576b3e](https://github.com/BloopAI/vibe-kanban/tree/09576b3e6589abe3ee11d090fc1abd506bc39272) | 2243 | 1834 | `9 0 48 4 7 6 2 16 12 2` | [3](p04-p23.md) |
| [P05](../../../roadmap/agentkernel-v2-projects.md#p05) Paradev（原 Superset） | [c4b5123e](https://github.com/ParadevAI/Paradev/tree/c4b5123e1d170a3559068cfc48e8628df3fc1efb) | 20023 | 18921 | `164 0 407 46 23 35 32 17 87 248` | [4](p04-p23.md) |
| [P06](../../../roadmap/agentkernel-v2-projects.md#p06) OpenChamber | [77238646](https://github.com/openchamber/openchamber/tree/77238646834926a445f21f1bb31efbb440215194) | 14270 | 12414 | `144 0 475 59 9 81 48 3 273 599` | [5](p04-p23.md) |
| [P07](../../../roadmap/agentkernel-v2-projects.md#p07) cmux | [80801f65](https://github.com/manaflow-ai/cmux/tree/80801f653fd928f7f154e7702548d808d4c270b8) | 23500 | 21530 | `54 5 133 22 7 358 231 9 343 393` | [3](p04-p23.md) |
| [P08](../../../roadmap/agentkernel-v2-projects.md#p08) AutoMaker | [5888d2e6](https://github.com/AutoMaker-Org/automaker/tree/5888d2e6f3618e06762803687ea7b181c10edcbd) | 1598 | 1553 | `12 0 131 25 0 18 25 2 76 47` | [3](p04-p23.md) |
| [P09](../../../roadmap/agentkernel-v2-projects.md#p09) Xum（原 Mux） | [07f3daad](https://github.com/coder/xum/tree/07f3daad4adea779d4f2a57cd8beccf6bc5917c3) | 6023 | 5813 | `21 2 229 23 34 81 34 4 102 419` | [4](p04-p23.md) |
| [P10](../../../roadmap/agentkernel-v2-projects.md#p10) Coder Agents（接替 Coder Tasks） | [e0ec4866](https://github.com/coder/coder/tree/e0ec4866a3f3b9cca2888c068ab5439b3e2e9aaf) | 13975 | 8291 | `40 0 65 12 22 10 29 40 19 94` | [4](p04-p23.md) |
| [P11](../../../roadmap/agentkernel-v2-projects.md#p11) HAPI | [6795c2d7](https://github.com/tiann/hapi/tree/6795c2d74e7f4afb44d30a3191d8c48a36b7805a) | 4421 | 3948 | `8 0 74 3 35 18 20 0 33 215` | [4](p04-p23.md) |
| [P12](../../../roadmap/agentkernel-v2-projects.md#p12) dmux | [8cb3d926](https://github.com/standardagents/dmux/tree/8cb3d926631a9349ab67f7ece41d218427ac7e24) | 820 | 621 | `8 0 29 3 0 5 3 0 17 32` | [3](p04-p23.md) |
| [P13](../../../roadmap/agentkernel-v2-projects.md#p13) KanDev | [8c3c89b0](https://github.com/kdlbs/kandev/tree/8c3c89b04dd7aae4e7831ffc15796bc2a8ff2053) | 42839 | 41010 | `1686 1 764 117 30 187 143 77 734 3536` | [5](p04-p23.md) |
| [P14](../../../roadmap/agentkernel-v2-projects.md#p14) CodeNomad | [da22856a](https://github.com/NeuralNomadsAI/CodeNomad/tree/da22856a7dbd8e8b400070a428f8d4a78c17dd9a) | 4765 | 4424 | `42 0 60 4 1 37 13 4 63 71` | [4](p04-p23.md) |
| [P15](../../../roadmap/agentkernel-v2-projects.md#p15) AionUi | [f868eeeb](https://github.com/Vizo-AI/AionUi/tree/f868eeeb6e499bdd81af2ed9a2ee9441259eb1d9) | 1740 | 1344 | `16 0 8 6 0 12 7 2 7 5` | [3](p04-p23.md) |
| [P16](../../../roadmap/agentkernel-v2-projects.md#p16) Emdash Classic | [4640e973](https://github.com/generalaction/emdash/tree/4640e97336175044b8afafbf3e0fa66747f12c78) | 6021 | 5830 | `13 0 76 5 0 27 12 2 24 204` | [3](p04-p23.md) |
| [P17](../../../roadmap/agentkernel-v2-projects.md#p17) Jean | [69abaeb5](https://github.com/coollabsio/jean/tree/69abaeb54437f40b851ae302c782a8ff85503d22) | 3157 | 2512 | `8 0 192 58 4 20 33 1 41 238` | [3](p04-p23.md) |
| [P18](../../../roadmap/agentkernel-v2-projects.md#p18) CodexMonitor | [dd61b9ab](https://github.com/Dimillian/CodexMonitor/tree/dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5) | 860 | 744 | `3 0 32 7 0 20 2 0 10 28` | [3](p04-p23.md) |
| [P19](../../../roadmap/agentkernel-v2-projects.md#p19) Happy 与 Happy Agent | [d2bd4457](https://github.com/slopus/happy/tree/d2bd44570b6db34a7b66bce468004a62231614da) | 9361 | 6318 | `34 0 32 14 6 16 2 8 52 109` | [3](p04-p23.md) |
| [P20](../../../roadmap/agentkernel-v2-projects.md#p20) CloudCLI（Claude Code UI） | [e8ae3b0a](https://github.com/siteboon/claudecodeui/tree/e8ae3b0a477c8a899c0feeea540ae2aeaae70843) | 1336 | 1156 | `4 0 35 10 8 5 8 0 19 52` | [4](p04-p23.md) |
| [P21](../../../roadmap/agentkernel-v2-projects.md#p21) Agent Deck | [7092b1b0](https://github.com/asheshgoplani/agent-deck/tree/7092b1b08c12fca32c55adeb8e4a9bb843c04fa7) | 8487 | 6269 | `44 0 50 4 1 57 25 6 61 367` | [3](p04-p23.md) |
| [P22](../../../roadmap/agentkernel-v2-projects.md#p22) Herdr | [fc0f99a5](https://github.com/herdrdev/herdr/tree/fc0f99a5c54e40e60270c4f91c20ebaef03bb924) | 3113 | 1710 | `134 1 21 8 1 13 13 0 12 6` | [3](p04-p23.md) |
| [P23](../../../roadmap/agentkernel-v2-projects.md#p23) Warp | [4636c671](https://github.com/warpdotdev/warp/tree/4636c671ddf3840a2793481ca879ad13203c3f26) | 6670 | 5733 | `146 2 196 20 5 39 78 15 17 75` | [3](p04-p23.md) |
| [P24](../../../roadmap/agentkernel-v2-projects.md#p24) Zed | [a83ce671](https://github.com/zed-industries/zed/tree/a83ce67129ca2ba66addf5f5707cd2aa775f9f5b) | 4057 | 2909 | `15 1 155 2 0 51 47 4 20 22` | [2](p24-p43.md) |
| [P25](../../../roadmap/agentkernel-v2-projects.md#p25) VS Code（Code - OSS） | [ad791506](https://github.com/microsoft/vscode/tree/ad79150669ec7bdb26575cddb46783b9c3595d87) | 21772 | 19202 | `68 0 573 74 71 160 39 5 157 606` | [2](p24-p43.md) |
| [P26](../../../roadmap/agentkernel-v2-projects.md#p26) Cline | [9989d143](https://github.com/cline/cline/tree/9989d14323e87ca176c90916100e9437751b9129) | 4585 | 4213 | `68 3 191 17 46 87 26 6 74 188` | [2](p24-p43.md) |
| [P27](../../../roadmap/agentkernel-v2-projects.md#p27) oh-my-codex（OMX） | [61d530db](https://github.com/Yeachan-Heo/oh-my-codex/tree/61d530db91628cb4bc4571ea337806530f358bea) | 1906 | 1873 | `93 0 99 0 4 26 15 0 59 194` | [2](p24-p43.md) |
| [P28](../../../roadmap/agentkernel-v2-projects.md#p28) oh-my-openagent | [c5e91502](https://github.com/code-yeongyu/oh-my-openagent/blob/c5e91502165b0d5e709a733ad23c0254b8238253/README.md) | 公开资料 | 见增补 | 不读取受限实现 | [2](p24-p43.md) |
| [P29](../../../roadmap/agentkernel-v2-projects.md#p29) Multica | [4be41e52](https://github.com/multica-ai/multica/blob/4be41e52a018792c7c4ecd284596840ee4101ca8/README.md) | 公开资料 | 见增补 | 不读取受限实现 | [2](p24-p43.md) |
| [P30](../../../roadmap/agentkernel-v2-projects.md#p30) Gas City | [828eafec](https://github.com/gastownhall/gascity/tree/828eafece0cfbd19083226b94a37a8be68182d8b) | 11051 | 9990 | `112 6 35 1 2 80 31 0 44 497` | [2](p24-p43.md) |
| [P31](../../../roadmap/agentkernel-v2-projects.md#p31) Agent Orchestrator（Orchestrator.inc） | [9a816a3b](https://github.com/OrchestratorInc/agent-orchestrator/tree/9a816a3bbee095bdfba2bade347184daf0a520d2) | 11597 | 10812 | `49 10 376 82 26 165 51 57 240 858` | [3](p24-p43.md) |
| [P32](../../../roadmap/agentkernel-v2-projects.md#p32) Gas Town | [c781c120](https://github.com/gastownhall/gastown/tree/c781c1204077a55db0f0a5413293d518ca69ee43) | 1565 | 1513 | `41 5 26 1 1 22 8 0 17 65` | [2](p24-p43.md) |
| [P33](../../../roadmap/agentkernel-v2-projects.md#p33) Claude Squad | [070eb938](https://github.com/smtg-ai/claude-squad/tree/070eb9387cda2be2e64aa1a32ee81be160c457a1) | 86 | 76 | `1 0 3 0 0 2 2 0 3 1` | [2](p24-p43.md) |
| [P34](../../../roadmap/agentkernel-v2-projects.md#p34) Agent of Empires | [c2e12856](https://github.com/agent-of-empires/agent-of-empires/tree/c2e128562141d855bbdddd0ef6f5fbacc52d1535) | 3046 | 2857 | `13 1 137 13 6 39 22 6 37 65` | [2](p24-p43.md) |
| [P35](../../../roadmap/agentkernel-v2-projects.md#p35) NTM（Named Tmux Manager） | [v1.42.0](https://github.com/Dicklesworthstone/ntm/releases/tag/v1.42.0) | 公开资料 | 见增补 | 不读取受限实现 | [2](p24-p43.md) |
| [P36](../../../roadmap/agentkernel-v2-projects.md#p36) Codex CLI | [cfbdbdcc](https://github.com/openai/codex/tree/cfbdbdcc4a6308425c91e70d30fca332f1bdd530) | 11595 | 8898 | `18 3 238 6 42 164 32 1 53 127` | [2](p24-p43.md) |
| [P37](../../../roadmap/agentkernel-v2-projects.md#p37) OpenCode | [48847441](https://github.com/anomalyco/opencode/tree/48847441809689c7e1362a3ac657a4d7a0034fa7) | 18381 | 12820 | `143 2 338 19 28 61 43 14 46 95` | [2](p24-p43.md) |
| [P38](../../../roadmap/agentkernel-v2-projects.md#p38) Gemini CLI | [d27a9316](https://github.com/google-gemini/gemini-cli/tree/d27a9316881a8e3d9d63bdfc8576422b0cd0a9d1) | 3089 | 2708 | `38 0 81 3 11 68 24 3 32 162` | [2](p24-p43.md) |
| [P39](../../../roadmap/agentkernel-v2-projects.md#p39) goose | [250d77de](https://github.com/aaif-goose/goose/tree/250d77def390b48065d22aa8841e1404361b69d8) | 2680 | 2141 | `46 1 31 4 2 11 11 0 13 13` | [2](p24-p43.md) |
| [P40](../../../roadmap/agentkernel-v2-projects.md#p40) OpenHands Software Agent SDK | [de083aaa](https://github.com/OpenHands/software-agent-sdk/tree/de083aaac0ffa744f25bca5ff09adcd10b892a57) | 2454 | 2339 | `27 1 52 0 14 31 18 0 14 88` | [2](p24-p43.md) |
| [P41](../../../roadmap/agentkernel-v2-projects.md#p41) Symphony | [be10a1b7](https://github.com/openai/symphony/tree/be10a1b79df723d6d7612b5651c8522704dafb2e) | 132 | 109 | `5 0 9 0 1 6 0 0 1 0` | [2](p24-p43.md) |
| [P42](../../../roadmap/agentkernel-v2-projects.md#p42) Paperclip | [0b393392](https://github.com/paperclipai/paperclip/tree/0b393392039e19339cae75227195723fbe0b9bf5) | 20628 | 19411 | `295 23 613 78 36 181 125 94 346 1087` | [3](p24-p43.md) |
| [P43](../../../roadmap/agentkernel-v2-projects.md#p43) OpenClaw | [a6984072](https://github.com/openclaw/openclaw/tree/a6984072e3502ea49776e25961ea99bbebf4b13d) | 71048 | 68192 | `262 10 2673 76 181 740 316 24 1417 3481` | [3](p24-p43.md) |
| [P44](../../../roadmap/agentkernel-v2-projects.md#p44) Hermes Agent | [0ae2795d](https://github.com/NousResearch/hermes-agent/tree/0ae2795d35be86184bcf6e761a6472b5e177505a) | 34589 | 29521 | `364 10 619 40 8 222 60 8 224 1662` | [2](p44-p63.md) |
| [P45](../../../roadmap/agentkernel-v2-projects.md#p45) AgentScope | [818e574b](https://github.com/agentscope-ai/agentscope/tree/818e574b50e29e6336da88c00e70a3e049cb0e19) | 1511 | 1480 | `2 0 64 0 0 24 7 0 4 76` | [2](p44-p63.md) |
| [P46](../../../roadmap/agentkernel-v2-projects.md#p46) Agent Relay SDK | [0e369290](https://github.com/AgentWorkforce/relay/tree/0e36929037ae563c2dac2817b952903bbeb248e8) | 3161 | 3035 | `550 5 86 7 4 102 34 2 54 67` | [3](p44-p63.md) |
| [P47](../../../roadmap/agentkernel-v2-projects.md#p47) Agentproto Runtime | [df431a70](https://github.com/agentproto/ts/tree/df431a704c683de926b3dd8f7cb085b2a84e9b3c) | 9538 | 9046 | `108 0 651 10 61 160 69 2 298 916` | [2](p44-p63.md) |
| [P48](../../../roadmap/agentkernel-v2-projects.md#p48) Agentbox（rlaope） | [dcb4fef3](https://github.com/rlaope/agentbox/tree/dcb4fef325768262b8dce60ebab966f2d3714c7a) | 75 | 72 | `1 0 1 0 0 0 0 0 0 2` | [3](p44-p63.md) |
| [P49](../../../roadmap/agentkernel-v2-projects.md#p49) MCP Agent Mail（Rust） | [8658fc4c](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/8658fc4c0eeaaee9eef27f0f560a722ad44b69ab/README.md) | 公开资料 | 见增补 | 不读取受限实现 | [3](p44-p63.md) |
| [P50](../../../roadmap/agentkernel-v2-projects.md#p50) Rivet Sandbox Agent | [7a46bf33](https://github.com/rivet-dev/agents/tree/7a46bf33b00d230b1ec60bf55cbbb5e528184c55) | 1448 | 1258 | `30 0 37 0 5 6 6 5 14 5` | [2](p44-p63.md) |
| [P51](../../../roadmap/agentkernel-v2-projects.md#p51) Crew（dichovsky） | [f329dae7](https://github.com/dichovsky/crew/tree/f329dae74788917034e0dce5a70dc29a605aa8a6) | 321 | 312 | `8 1 18 1 0 7 5 2 5 33` | [2](p44-p63.md) |
| [P52](../../../roadmap/agentkernel-v2-projects.md#p52) LangGraph | [50690188](https://github.com/langchain-ai/langgraph/tree/5069018864d5f07dd862dce5deceed63de5523da) | 714 | 603 | `6 1 61 0 0 26 3 11 25 83` | [3](p44-p63.md) |
| [P53](../../../roadmap/agentkernel-v2-projects.md#p53) Microsoft Agent Framework | [6399b77f](https://github.com/microsoft/agent-framework/tree/6399b77f484cb6d2b537f2c4b5efd62048886ba2) | 5855 | 4954 | `137 0 281 17 193 165 112 7 265 179` | [2](p44-p63.md) |
| [P54](../../../roadmap/agentkernel-v2-projects.md#p54) CrewAI | [7122963e](https://github.com/crewAIInc/crewAI/tree/7122963e4f05905a6c9581f8669830f362b4c5a6) | 57865 | 57722 | `3089 1 43 0 1 15 16 1 7 60` | [2](p44-p63.md) |
| [P55](../../../roadmap/agentkernel-v2-projects.md#p55) OpenAI Agents SDK Python | [f378d955](https://github.com/openai/openai-agents-python/tree/f378d9550aaecafa8254b8ff11f3a71b5d00501e) | 1946 | 1835 | `116 0 102 1 24 20 11 2 17 160` | [2](p44-p63.md) |
| [P56](../../../roadmap/agentkernel-v2-projects.md#p56) Google ADK Python | [16cba76f](https://github.com/google/adk-python/tree/16cba76fc36b4ebdde971e68477272707ee8a4ca) | 3140 | 3071 | `103 0 91 0 39 39 7 0 123 159` | [2](p44-p63.md) |
| [P57](../../../roadmap/agentkernel-v2-projects.md#p57) Mastra | [9801c3ed](https://github.com/mastra-ai/mastra/tree/9801c3edbf9c9b36b098e771561280862919a988) | 29504 | 28240 | `234 2 1146 53 181 187 87 59 483 1817` | [3](p44-p63.md) |
| [P58](../../../roadmap/agentkernel-v2-projects.md#p58) Pi 与 pi-durable | [c5896f35](https://github.com/earendil-works/pi/tree/c5896f350e5751bf2a9f95f9b4a4379379635393) | 9308 | 8494 | `37 0 100 12 6 18 49 0 43 208` | [3](p44-p63.md) |
| [P59](../../../roadmap/agentkernel-v2-projects.md#p59) Pi Messenger | [a704e720](https://github.com/nicobailon/pi-messenger/blob/a704e7202fa5a7d9fa4b95e8c87cf46950bc3444/README.md) | 公开资料 | 见增补 | 不读取受限实现 | [2](p44-p63.md) |
| [P60](../../../roadmap/agentkernel-v2-projects.md#p60) oh-my-claudecode（OMC） | [f9a1e580](https://github.com/Yeachan-Heo/oh-my-claudecode/tree/f9a1e580ad6085ad5171edb34e7748930c2be923) | 15011 | 6328 | `126 9 224 5 23 127 23 3 118 767` | [5](p44-p63.md) |
| [P61](../../../roadmap/agentkernel-v2-projects.md#p61) Deep Agents（LangChain） | [955f27aa](https://github.com/langchain-ai/deepagents/tree/955f27aa8d3fcb652de8c1359a98079d4b032a5a) | 2008 | 1794 | `31 1 59 0 5 58 17 1 57 195` | [2](p44-p63.md) |
| [P62](../../../roadmap/agentkernel-v2-projects.md#p62) MetaGPT | [11cdf466](https://github.com/FoundationAgents/MetaGPT/tree/11cdf466d042aece04fc6cfd13b28e1a70341b1f) | 1255 | 1074 | `3 0 7 0 1 0 0 0 2 1` | [2](p44-p63.md) |
| [P63](../../../roadmap/agentkernel-v2-projects.md#p63) Microsoft AutoGen（历史对照） | [83909851](https://github.com/microsoft/autogen/tree/8390985108cb1e3881f5f7297765758d8ad2540c) | 1837 | 1511 | `17 0 42 2 0 15 5 8 15 16` | [2](p44-p63.md) |

## 复查方法与限制

以项目号和仓库内相对路径为键，不跨仓去重。Git 树计含链接的 blob，不展开子模块。对固定归档读取常规文件，限 1 MiB 以内，后缀为 ts、tsx、js、jsx、mts、mcs、cts、ccs，另含 py、pyi、go、rb、md、mdx、rs、swift、ex、exs、kt、java、cs、vue、svelte、sql、proto、json、yaml、yml、toml。复审核对后另读 13,884 个文件，补入 mjs、cjs、sh、bash、zsh、ps1、dart、lua、scala、graphql、gql、rsx、kts、tsx.in、cpp、cc、h、hpp、m、mm、proto3、exs.in、vuex、fs、swiftinterface、html、css，已并入表中。排除 vendor、node_modules、dist、third_party、generated、i18n、translations、translation、locale、locales、testdata、fixtures、snapshots、snapshot、__snapshots__、.venv 目录和压缩或打包的 JS。采用固定后缀与路径模式，不用本机忽略规则。遇归档换行转换时复核 Git blob。各语言使用同一组匹配模式，不解析语法树。P43 的递归返回被截断，在截断目录起逐个顶层子树补齐。

按下列正则筛选协作路径或单行。若整条路径命中，则检索文件中每个非空且不超过 600 字符的行，否则该行还须命中主题。文档只查 D，测试只查 Q，其余查另八类，每个文件每类最多一次。文件后缀和目录忽略大小写。测试路径片段按 test、tests、spec、__tests__、e2e、testing、testcases 之一识别，边界为路径首尾或点、斜线、下划线、短横线。以下模式默认区分大小写，`(?i)` 表示忽略大小写。压缩产物、非标准后缀、语言运行时生成的注册表另核。文件命中不能代替正反例，禁止用十列的总和计算功能覆盖率。

```text
topic  (?i)sub[-_ ]?agent|delegat|orchestrat|handoff|approv|inbox|mailbox|worktree|(?:task|team|session|job|agent)[_ .-]?(?:run|dispatch|switch|queue|messag|send|wait|claim|resume|stop|start|cancel|spawn|retry|fork|lease|pool|schedul|work)|multi[-_ ]?agent|workflow|swarm|worker[-_ ]?(?:stop|start|pool|claim|message)|agent[-_ ]?team|agent[-_ ]?mail|parallelagent|checkpoint|interrupt\(|request[_-]?permission|peer[-_]?session|team[-_]?mode|task[-_]?graph|(?:spawn|send|wait|stop|resume|cancel|list)[_ -]?(?:agent|task|session)
D  ^\s*#{1,5}\s+\S
C  \.(?:command|addCommand|add_parser|subcommand)\s*\(|\bUse:\s*"|(?:@(?:click|app|cli|main)\.command|#\[command|@(?:.*\.)?cli\.group)
S  ^\s*(?:export (?:declare |default |abstract |async |type )*(?:function|class|interface|type|const|\{|\*)|pub (?:async )?(?:fn|struct|trait|enum|mod|use)|(?:async )?def [a-zA-Z]|func [A-Z]|class [A-Z])
U  (?i)on(?:press|click|tap|triggered|select)[\s=:]|(?:registerAction|registerCommand|addAction|keybind|button\(|\bmenuitem\b|\.action\()
K  (?i)(?:process\.env|os\.(?:getenv|environ)|env::var|envconfig|configuration\.|config\.|settings\.|flag\.|\.option\(|serde\(default|\.default\()
T  (?i)(?:register_?tool|create_?tool|define_?tool|@tool|\btool\(|toolname|name\s*[:=]\s*.(?:[a-z_]+_(?:agent|task|message)|(?:agent|task|message)_\w+))
V  (?i)(?:\.emit\(|publish\(|\.subscribe\(|\.dispatch\(|event_?(?:type|name)|\bevent\.(?:kind|type)|addEventListener\(|\.on\()
B  (?i)(?:CREATE TABLE|ALTER TABLE|INSERT INTO|saveCheckpoint|save_state|\.persist\(|saveSession|\.transaction\(|\.beginTx\(|__tablename__\s*=|sqliteTable\(|pgTable\()
F  (?i)(?:catch\s*[(\{]|except |throw |return Err\(|if err != nil|\.reject\(|RetryPolicy)
Q  (?i)^\s*(?:it\(|test\(|describe\(|func Test|(?:async )?def test_|#\[.*test\]|(?:async )?fn test_|@test|@Test\b|test\.)
```

## 原始来源中没有固定文件提交的 24 条

查阅于 2026-12-30。网页保留查阅日与核查的行为，GitHub 记录另列对象状态或更新时间。用户报告只证明有人提出过该问题，归档记录和合并记录不能证明当下行为。API 返回的日期按 UTC。

| 项目 | 资料 | 当次状态 | 对照重点 |
|---|---|---|---|
| P01 | [重试复现讨论](https://github.com/pingdotgg/t3code/issues/65341#issuecomment-8058881337) | 评论 2026-12-25 | 复用运行号时仍须区分重试代次 |
| P02 | [错配反馈](https://github.com/stablyai/orca/issues/76712#issuecomment-7986947961) | 评论 2026-12-23 | 按请求查答复，不能取最后一条聊天 |
| P03 | [独立确认反馈](https://github.com/getpaseo/paseo/issues/11909#issuecomment-7496506605) | 评论 2026-12-07 | 显式排队和独立确认分开 |
| P04 | [社区维护公告](https://www.vibekanban.com/blog/shutdown) | 官方页面 | 维护主体变化，不能当作采用意向 |
| P04 | [用户提出排队需求](https://github.com/BloopAI/vibe-kanban/issues/527) | 已关闭 2025-09-15 | 保留覆盖旧输入与有序队列两种策略 |
| P11 | [外部客户端查询诉求](https://github.com/tiann/hapi/issues/3191) | 开放 2026-12-28 | 外部查询需求与内部回执分开 |
| P12 | [恢复时重复窗格反馈](https://github.com/standardagents/dmux/issues/81) | 开放 2026-04-21 | 恢复时误识别重复窗格 |
| P31 | [忙碌执行者未取信的报告](https://github.com/OrchestratorInc/agent-orchestrator/issues/11461) | 开放 2026-12-15 | 忙碌执行者跨轮未取信 |
| P35 | [作者的项目介绍](https://jeffreyemanuel.com/projects/named-tmux-manager) | 官方页面 | 按类型广播和持久会话 |
| P35 | [v1.42.0 派发与通知变更](https://github.com/Dicklesworthstone/ntm/releases/tag/v1.42.0) | 发行说明 2026-12-14 | 多条件轮换与兼容写入 |
| P35 | [窗格身份发布顺序及修复版本](https://github.com/Dicklesworthstone/ntm/issues/255) | 已关闭 2026-08-20 | 新窗格身份发布之前不得投递 |
| P35 | [注册成功和响应不一致的问题](https://github.com/Dicklesworthstone/ntm/issues/97) | 已关闭 2026-03-23 | 请求显示忙碌仍可能已创建 |
| P52 | [检查点与部分写入](https://docs.langchain.com/oss/python/langgraph/checkpointers) | 官方页面 | 已提交的部分写入不能重复执行 |
| P53 | [检查点与恢复](https://learn.microsoft.com/en-us/agent-framework/workflows/checkpoints) | 官方页面 | 入口与轮末检查点分测 |
| P53 | [失败或取消后丢弃暂存状态的修复](https://github.com/microsoft/agent-framework/pull/8819) | 已合并 e7ca6c21 2026-10-12 | 失败和取消不发布暂存更新 |
| P54 | [流程与管理者设置](https://docs.crewai.com/v1.15.56/en/concepts/processes) | 官方页面 | 流程和管理者选择 |
| P54 | [恢复及派生新分支](https://docs.crewai.com/v1.15.56/en/concepts/checkpointing) | 官方页面 | 从快照继续与新分支分开 |
| P55 | [专家工具和交接](https://openai.github.io/openai-agents-python/multi_agent/) | 官方页面 | 咨询和交接选不同控制权 |
| P55 | [人工审批与恢复](https://openai.github.io/openai-agents-python/human_in_the_loop/) | 官方页面 | 恢复前重新核验工具批准 |
| P57 | [工作流控制流](https://mastra.ai/docs/workflows/control-flow) | 官方页面 | 分支、遍历和并行分别取证 |
| P57 | [共享状态](https://mastra.ai/docs/workflows/workflow-state) | 官方页面 | 共享值与单步结果分开 |
| P57 | [挂起与恢复](https://mastra.ai/docs/workflows/suspend-and-resume) | 官方页面 | 嵌套路径和集合项定位 |
| P61 | [同步和异步子任务对照](https://docs.langchain.com/oss/python/deepagents/async-subagents) | 官方页面 | 异步子项与主管继续工作 |
| P63 | [官方归档日期及只读状态](https://github.com/microsoft/autogen) | 已归档，元数据更新 2026-12-29 | 历史对照，归档不计维护承诺 |
