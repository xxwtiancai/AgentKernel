"""Fixed-rate foreground probe, driven only by the trial's start and final exit."""

import json
import select
import sys
import time
import zlib


def now():
    return time.clock_gettime_ns(time.CLOCK_MONOTONIC)


def probe(period_ms):
    print("ready", flush=True)
    start = int(input())
    data = bytes(range(256)) * 128
    samples = []
    count = None
    while count is None or len(samples) < count:
        # The driver tells us the required sample count only after every
        # client exits. Drain any backlog against the original deadlines.
        if count is None and len(samples) >= 100 and select.select([sys.stdin], [], [], 0)[0]:
            count = int(input())
            continue
        due = start + len(samples) * period_ms * 1_000_000
        while now() < due:
            time.sleep(max(0, due - now()) / 1e9)
        if zlib.decompress(zlib.compress(data)) != data:
            raise ValueError("probe failed")
        samples.append(round((now() - due) / 1e6, 3))
    print(json.dumps(samples[:count]))


if __name__ == "__main__":
    probe(int(sys.argv[1]))
