# Measurement provenance

[Development status](progress.md) · [中文进度](progress.zh-CN.md) · [Evidence inventory](../benchmarks/results/index.json)

The first 22 commits were prepared for publication using GitHub's private
commit address. The original and public trees were compared byte for byte
by Git tree ID. The source, commit order and timestamps are unchanged.
Changing identity metadata changes commit IDs, including those of child
commits. One commit message also points to its equivalent public predecessor.

The raw measurements are unmodified. The `runtime_source` field in the
[RC2 record](../benchmarks/results/runtime-v0.2.0-rc.2-darwin-arm64.json)
uses the original local ID. Use the corresponding public revision below
when checking out a historical build. Both trees contain the same files.
The newer protocol checks on main have their own tests.

原始实测文件保留本地提交号。公开时改用 GitHub 隐私邮箱，原有 22 个提交的文件树、顺序和时间不变。复现时请使用右列的公开提交。RC2 记录中的 `runtime_source` 对应 `dc891ccce`。

| Recorded revision | Equivalent public revision |
| --- | --- |
| `736eaae4f2e4` | [`3bd1e2f7d6be`](https://github.com/xxwtiancai/AgentKernel/commit/3bd1e2f7d6becdfe3385cca2a76cc7e1e4c7542c) |
| `6a31ba0a47dd` | [`ab8e7e99facc`](https://github.com/xxwtiancai/AgentKernel/commit/ab8e7e99facc8d3febc5b70a51993cd715be36c1) |
| `462cc765c65e` | [`504de466aa81`](https://github.com/xxwtiancai/AgentKernel/commit/504de466aa81a69436db1eb06a9e3bcf44e8acf3) |
| `ec604e74c5e4` | [`f2f5bd81329d`](https://github.com/xxwtiancai/AgentKernel/commit/f2f5bd81329d1af18464a9eaa71c77983d877ccf) |
| `08e584f24697` | [`b934b2bced4a`](https://github.com/xxwtiancai/AgentKernel/commit/b934b2bced4a4ef9acfaa6616a187679848ae7ab) |
| `4f7b4d64e74d` | [`ef5d919f2c09`](https://github.com/xxwtiancai/AgentKernel/commit/ef5d919f2c09c8db0947250ed1d06999f753e221) |
| `e0737654e647` | [`116baf1485a8`](https://github.com/xxwtiancai/AgentKernel/commit/116baf1485a8618a368221956dc05313b8d07768) |
| `a0959a183606` | [`dc891ccce3a8`](https://github.com/xxwtiancai/AgentKernel/commit/dc891ccce3a81e4c04639460d123aea373208f0f) |
