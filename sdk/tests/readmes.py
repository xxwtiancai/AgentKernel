"""Run the first copyable Python and Node blocks as package consumers."""

import os
import re
import subprocess
import sys
from pathlib import Path

root = Path(os.environ["GITHUB_WORKSPACE"])
for language, command in (("python", [sys.executable, "-I", "-c"]), ("javascript", ["node", "--input-type=module", "--eval"])):
    samples = []
    for name in ("README.md", "README.zh-CN.md"):
        text = (root / name).read_text(encoding="utf-8")
        samples.append(re.findall(r"```" + language + r"\n(.*?)\n```", text, re.DOTALL)[-1])
    assert samples[0] == samples[1], "translated quickstarts diverged"
    output = subprocess.check_output([*command, samples[0]], text=True, timeout=10)
    assert output.strip() == "compile -> quick check -> full suite", output
    print(language, output.strip())
