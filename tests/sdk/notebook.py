"""Execute the notebook's Python cells using the clean CI installation."""

import ast
import asyncio
import inspect
import json
from pathlib import Path


async def main():
    env = {}
    book = json.loads(Path("quickstart.ipynb").read_text())
    for cell in book["cells"]:
        if cell["cell_type"] != "code":
            continue
        source = "".join(cell["source"])
        if source.startswith("%pip install"):
            continue
        code = compile(source, cell["id"], "exec", flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT)
        value = eval(code, env)
        if inspect.isawaitable(value):
            await value
    assert callable(env["run_tool"])


asyncio.run(main())
