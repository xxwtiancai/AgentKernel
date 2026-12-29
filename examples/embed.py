"""Run real project checks with one slot. No CLI or credentials required."""

import asyncio
import sys
import tempfile
from pathlib import Path

from agentkernel_scheduler import Scheduler


async def main():
    queue = Scheduler(limit=1)
    started = []
    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "cart.py").write_text("def total(prices): return sum(prices)\n")
        Path(folder, "test_cart.py").write_text(
            "import unittest, cart\n"
            "class Checkout(unittest.TestCase):\n"
            "    def test_total(self): self.assertEqual(cart.total([2, 3]), 5)\n"
        )

        async def check(name, *args):
            started.append(name)
            print("Starting", name, flush=True)
            child = await asyncio.create_subprocess_exec(sys.executable, *args, cwd=folder)
            try:
                code = await child.wait()
            except asyncio.CancelledError:
                if child.returncode is None:
                    try:
                        child.kill()
                    except ProcessLookupError:
                        pass
                await child.wait()
                raise
            if code:
                raise RuntimeError(f"{name} failed")

        results = await asyncio.gather(
            queue.run("build", check, "compile", "-m", "py_compile", "cart.py"),
            queue.run("build", check, "full suite", "-m", "unittest"),
            queue.run("review", check, "quick check", "-c", "import cart; assert cart.total([]) == 0"),
            return_exceptions=True,
        )
        for result in results:
            if isinstance(result, BaseException):
                raise result
    assert started == ["compile", "quick check", "full suite"]
    print("All checks passed.", queue.status())


if __name__ == "__main__":
    asyncio.run(main())
