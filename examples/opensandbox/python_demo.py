"""Schedule foreground commands on an existing OpenSandbox. Ownership stays with the caller."""

import asyncio
import os

from opensandbox.config import ConnectionConfig
from opensandbox.sandbox import Sandbox

from agentkernel_scheduler import Scheduler


async def check(sandbox: Sandbox) -> None:
    queue = Scheduler(limit=1)
    started = []

    async def tool(label, argv):
        started.append(label)
        return await sandbox.commands.run(argv)

    results = await asyncio.gather(
        queue.run("build", tool, "prepare", ["/bin/echo", "prepare"]),
        queue.run("build", tool, "suite", ["/bin/echo", "suite"]),
        queue.run("review", tool, "review", ["/bin/echo", "review"]),
        return_exceptions=True,
    )
    for result in results:
        if isinstance(result, BaseException):
            raise result
    assert started == ["prepare", "review", "suite"]
    assert [r.exit_code for r in results] == [0, 0, 0]
    assert [r.logs.stdout[0].text.strip() for r in results] == ["prepare", "suite", "review"]
    failed = await queue.run("review", sandbox.commands.run, ["/bin/sh", "-c", "exit 7"])
    assert failed.exit_code == 7 and queue.status()["used"] == 0
    print("Python OpenSandbox:", started, "nonzero exit preserved:", failed.exit_code)


async def main():
    config = ConnectionConfig(
        domain=os.environ["OPEN_SANDBOX_DOMAIN"],
        protocol=os.environ.get("OPEN_SANDBOX_PROTOCOL", "https"),
        api_key=os.environ["OPEN_SANDBOX_API_KEY"],
    )
    sandbox = await Sandbox.connect(os.environ["SANDBOX_ID"], connection_config=config)
    try:
        await check(sandbox)
    finally:
        await sandbox.close()


if __name__ == "__main__":
    asyncio.run(main())
