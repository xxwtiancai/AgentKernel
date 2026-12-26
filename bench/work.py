"""Isolated benchmark payloads. Run in a private directory via benchmark.py."""

import fcntl
import json
import os
import resource
import sys
import time
import zlib
from contextlib import nullcontext


def now():
    # On macOS, Python 3.9 monotonic_ns() has a different epoch per process.
    return time.clock_gettime_ns(time.CLOCK_MONOTONIC)


def compress(units):
    data = bytes(range(256)) * 1024
    for _ in range(units):
        if zlib.decompress(zlib.compress(data)) != data:
            raise ValueError("round trip failed")
    return units


def payload(lanes, units, delay, lock):
    with open(lock, "a") if lock else nullcontext() as file:
        if file:
            try:
                fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return "busy", 75
        if lanes > 1:
            from concurrent.futures import ThreadPoolExecutor

            with ThreadPoolExecutor(lanes) as pool:
                done = sum(pool.map(compress, [units] * lanes))
        else:
            done = compress(units)
        time.sleep(delay / 1000)
        return done, 0


def probe(period_ms):
    # The driver starts the clock only after this process is ready. Keep the
    # original schedule even if a probe runs late and probes start to queue.
    print("ready", flush=True)
    start = int(input())
    data = bytes(range(256)) * 128
    latencies = []
    for i in range(100):
        due = start + i * period_ms * 1_000_000
        while now() < due:
            time.sleep(max(0, due - now()) / 1e9)
        if zlib.decompress(zlib.compress(data)) != data:
            raise ValueError("probe failed")
        latencies.append(round((now() - due) / 1e6, 3))
    print(json.dumps(latencies))


if __name__ == "__main__":
    if sys.argv[1] == "probe":
        probe(int(sys.argv[2]))
    else:
        entered = now()
        result, code = payload(*(int(value) for value in sys.argv[1:4]), sys.argv[4])
        usage = resource.getrusage(resource.RUSAGE_SELF)
        print(json.dumps({
            "entered": entered,
            "finished": now(),
            "done": result,
            "run": int(os.environ.get("RIPSAW_RUN", "0")),
            "cpu_ms": round((usage.ru_utime + usage.ru_stime) * 1000, 3),
            "rss_bytes": usage.ru_maxrss * (1 if sys.platform == "darwin" else 1024),
        }))
        sys.exit(code)
