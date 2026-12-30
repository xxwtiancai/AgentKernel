"""Fair scheduling for async tools sharing one host event loop."""

from __future__ import annotations

import asyncio
from collections import OrderedDict, deque
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from contextvars import ContextVar
from typing import Any, TypeVar

__all__ = ["Scheduler"]
T = TypeVar("T")


def _positive(value: int) -> int:
    if type(value) is not int or value <= 0:
        raise ValueError("capacity and weights must be positive integers")
    return value


class Scheduler:
    """Share one instance across sessions. Each operation costs one slot by default."""

    def __init__(self, limit: int = 2) -> None:
        self._limit = _positive(limit)
        self._used = self._running = self._waiting = 0
        self._queues: OrderedDict[str, deque[tuple[int, asyncio.Future[None]]]] = OrderedDict()
        self._last: str | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._scope: ContextVar[asyncio.Future[None] | None] = ContextVar("lease", default=None)

    def status(self) -> dict[str, int]:
        """A snapshot, without session names or tool arguments."""
        return dict(limit=self._limit, used=self._used, running=self._running, waiting=self._waiting)

    def resize(self, limit: int) -> None:
        """Adjust future admission. Running calls drain even when over budget."""
        _positive(limit)
        if self._loop is not None and self._loop is not asyncio.get_running_loop():
            raise RuntimeError("resize on the owning event loop")
        if any(w > limit and not f.cancelled() for queue in self._queues.values() for w, f in queue):
            raise ValueError("limit would strand a waiting request")
        self._limit = limit
        self._drain()

    def _drain(self) -> None:
        while self._queues and self._used < self._limit:
            session = next(iter(self._queues))
            if session == self._last and len(self._queues) > 1:
                self._queues.move_to_end(session)
                session = next(iter(self._queues))
            queue = self._queues[session]
            weight, ready = queue[0]
            if not ready.cancelled() and self._used + weight > self._limit:
                # Reserve this turn so a stream of cheap jobs cannot starve it.
                return
            queue.popleft()
            self._waiting -= 1
            if not queue:
                del self._queues[session]
            if ready.cancelled():
                continue
            if queue:
                self._queues.move_to_end(session)
            self._used += weight
            self._running += 1
            self._last = session
            ready.set_result(None)

    def _release(self, weight: int) -> None:
        self._used -= weight
        self._running -= 1
        if not self._running and not self._waiting:
            self._last = None
        self._drain()

    @asynccontextmanager
    async def slot(self, session: str, *, weight: int = 1) -> AsyncIterator[None]:
        """Hold capacity for an async block. Nesting the same scheduler is an error."""
        if not isinstance(session, str) or not session.strip():
            raise ValueError("session must be a nonempty string")
        if _positive(weight) > self._limit:
            raise ValueError("weight exceeds limit")
        loop = asyncio.get_running_loop()
        if self._loop is not None and self._loop is not loop:
            raise RuntimeError("use one Scheduler per event loop")
        self._loop = loop
        parent = self._scope.get()
        if parent is not None and not parent.done():
            raise RuntimeError("nested calls to the same Scheduler would risk deadlock")

        ready = loop.create_future()
        ticket = (weight, ready)
        queue = self._queues.setdefault(session, deque())
        queue.append(ticket)
        self._waiting += 1
        self._drain()
        try:
            await ready
        except asyncio.CancelledError:
            if not ready.cancelled():
                # The grant was issued but the calling task never resumed.
                self._release(weight)
            elif ticket in queue:
                queue.remove(ticket)
                self._waiting -= 1
                if not queue:
                    del self._queues[session]
                self._drain()
            raise

        lease = loop.create_future()
        token = self._scope.set(lease)
        try:
            yield
        finally:
            lease.set_result(None)
            try:
                self._scope.reset(token)
            finally:
                self._release(weight)

    async def run(
        self, session: str, operation: Callable[..., Awaitable[T]], /, *args: Any,
        weight: int = 1, **kwargs: Any,
    ) -> T:
        """Invoke an async function only after admission. Return its original result."""
        async with self.slot(session, weight=weight):
            return await operation(*args, **kwargs)
