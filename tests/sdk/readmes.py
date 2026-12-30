"""Run the copyable Python and Node blocks as clean package consumers."""

import os
import re
import subprocess
import sys
from pathlib import Path

root = Path(os.environ["GITHUB_WORKSPACE"])
for language, command, expected in (
    ("python", [sys.executable, "-I", "-c"], "compile -> quick check -> full suite"),
    ("javascript", ["node", "--input-type=module", "--eval"], "compile -> quick check -> full suite"),
    ("js", ["node", "--input-type=module", "--eval"], "request tests | tests included"),
):
    samples = []
    for name in ("README.md", "README.zh-CN.md"):
        text = (root / name).read_text(encoding="utf-8")
        samples.append(re.findall(r"```" + language + r"\n(.*?)\n```", text, re.DOTALL)[-1])
    assert samples[0] == samples[1], "translated quickstarts diverged"
    output = subprocess.check_output([*command, samples[0]], text=True, timeout=10)
    assert output.strip() == expected, output
    print(language, output.strip())

for name in ("README.md", "README.zh-CN.md"):
    text = (root / "docs" / "api" / name).read_text(encoding="utf-8")
    samples = re.findall(r"```js\n(.*?)\n```", text, re.DOTALL)
    for source, expected in zip(samples[:2], ("request tests | tests included", "start A"), strict=True):
        output = subprocess.check_output(["node", "--input-type=module", "--eval", source],
                                         text=True, timeout=10)
        assert output.strip() == expected, output
