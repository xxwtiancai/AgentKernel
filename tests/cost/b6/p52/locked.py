"""Project the pinned lock to the two runtime roots on CPython 3.13 Linux."""
import platform
import re
import sys
import tomllib
from collections import defaultdict
from pathlib import Path

assert sys.platform == "linux" and sys.version_info[:2] == (3, 13)
assert platform.machine() == "x86_64" and sys.implementation.name == "cpython"
source = Path(sys.argv[1])
with (source / "langgraph" / "uv.lock").open("rb") as stream:
    packages = defaultdict(list)
    for package in tomllib.load(stream)["package"]:
        packages[package["name"]].append(package)

local = {"langgraph": ".", "langgraph-checkpoint": "../checkpoint", "langgraph-sdk": "../sdk-py",
         "langgraph-prebuilt": "../prebuilt", "langgraph-checkpoint-sqlite": "../checkpoint-sqlite"}
active = {None: True, "platform_python_implementation != 'PyPy'": True, "sys_platform != 'emscripten'": True,
          "python_full_version < '3.13'": False,
          "python_full_version >= '3.12' and sys_platform == 'emscripten'": False}
pending = ["langgraph", "langgraph-checkpoint-sqlite"]
selected = set()
wheels = []
while pending:
    name = pending.pop()
    if name in selected:
        continue
    selected.add(name)
    package, = packages[name]
    if name in local:
        assert package["source"] == {"editable": local[name]}
        project = source / "langgraph" / local[name] / "pyproject.toml"
        with project.open("rb") as stream:
            assert tomllib.load(stream)["project"]["name"] == name
    else:
        assert package["source"] == {"registry": "https://pypi.org/simple"}
        assert re.fullmatch(r"[a-z0-9-]+", name) and re.fullmatch(r"[0-9.]+", package["version"])
        hashes = sorted({item["hash"] for item in package["wheels"]})
        assert hashes and all(re.fullmatch(r"sha256:[0-9a-f]{64}", value) for value in hashes)
        wheels.append(name + "==" + package["version"] + "".join(" --hash=" + value for value in hashes))
    for dependency in package.get("dependencies", ()):
        assert set(dependency) <= {"name", "marker"}
        if active[dependency.get("marker")]:
            pending.append(dependency["name"])
assert local.keys() <= selected
print("\n".join(sorted(wheels)))
