"""A real child process exits after its external effect and before settling."""

import asyncio
import json
import os
import sys

from agentkernel_scheduler.coordination import Team, step


@step
def issue(turn):
    with open(sys.argv[2], "x", encoding="utf-8") as out:
        json.dump({"id": turn.task_id, "attempt": turn.attempt_id, "grant": turn.grant}, out)
        out.flush()
        os.fsync(out.fileno())
    os._exit(73)


async def main():
    async with Team({"issue": issue}, path=sys.argv[1]) as team:
        first = await team.delegate("issue", "one", key="request")
        await first.result()


if __name__ == "__main__":
    asyncio.run(main())
