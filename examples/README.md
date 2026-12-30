# Start with a working example

| Your project | Start here | What to look for |
| --- | --- | --- |
| Two agents, one slot | [coordination.mjs](coordination.mjs) | A lead yields to a reviewer. Two questions called `review` return to the right jobs. |
| Platform with an existing database | [SQLite host](sqlite/README.md) | A committed result survives a restart. Duplicate events and stale claims are rejected. |
| Pi extension | [Single-file review command](../adapters/pi/README.md) | A lead joins two checks over one Git patch without executing repository code. |
| Paseo server plugin | [Paseo adapter](../integrations/paseo/README.md) | Two reviews on one session finish out of order. Reports carry an attempt ID. |
| I want to see the rule | [Queue lab](https://stackblitz.com/github/xxwtiancai/AgentKernel?file=examples%2Fplayground%2Findex.html&startScript=start&view=preview) · [source](playground/index.html) | Finish A1. B1 runs before A2. |
| Python notebook | [Open in Colab](https://colab.research.google.com/github/xxwtiancai/AgentKernel/blob/main/examples/quickstart.ipynb) · [notebook](quickstart.ipynb) | Compare one slot with two. |
| Async Python host | [embed.py](embed.py) | Real compile, review and test processes in a temporary project. |
| Node agent host | [embed.mjs](embed.mjs) | The same example using the installed JavaScript interface. |
| Sandbox-backed tools | [OpenSandbox](opensandbox/README.md) | Keep the original command result, including a nonzero exit code. |
| Separate agent CLIs | [Launchers](launchers.md) | Connect processes sharing a physical host. |

Run `node examples/coordination.mjs` from a checkout with Node 18+. It prints
`request tests | tests included`. The example uses deterministic file lists
so you can exercise delegation without a model, account or API key.

From the repository root with Node 18+ you can run `npm start` and open
[the local lab](https://github.com/xxwtiancai/AgentKernel/blob/main/examples/playground/server.mjs)
at `http://127.0.0.1:3000`. The server serves a single static page, without
a command API. Run `node examples/playground/server.mjs --build queue.html`
to produce a portable offline page. The scheduling decisions come from the
JavaScript core. Button clicks stand in for tool completion.

To run the local process examples, choose a runtime. No model, sandbox, Go
compiler, CLI installation or startup profile change is required.

```sh
python -m pip install .
python examples/embed.py
```

```sh
npm run demo
```

Both launch the quick check second even though it was submitted last.
The [SDK guide](../docs/api/README.md) describes cancellation and ownership.
