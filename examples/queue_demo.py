"""Run three Make targets in two local slots, without a server or user settings."""

import fcntl
import os
import select
import signal
import subprocess
import sys
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path

AK = Path(__file__).resolve().parents[1] / "bin/ak"
RECIPE = """build test check:
	@test "$$AK_AUTO_ACTIVE" = 1 && echo "$@" && read -r release
"""


def queued(proc, gate):
    # Observe actual admission ownership while both children hold their slots.
    with gate.open("rb") as f:
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline and proc.poll() is None:
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                if not select.select([proc.stdout], [], [], 0)[0]:
                    print("make check   waiting", flush=True)
                    return
                break
            fcntl.flock(f, fcntl.LOCK_UN)
            time.sleep(0.01)
    raise RuntimeError("did not observe the third target waiting")


def running(proc):
    target = proc.args[-1]
    if not select.select([proc.stdout], [], [], 8)[0] or proc.stdout.readline() != target.encode() + b"\n":
        raise RuntimeError(f"make {target} did not enter a local slot")
    print(f"make {target:<8}running", flush=True)


def finish(proc):
    extra, _ = proc.communicate(b"go\n", timeout=8)
    if proc.returncode or extra:
        raise RuntimeError(f"make {proc.args[-1]} did not finish cleanly")
    print(f"make {proc.args[-1]:<8}done", flush=True)


def demo(home):
    # A closed environment keeps agent config roots, shell hooks and Make
    # settings from the invoking terminal out of this disposable installation.
    # This demonstration deliberately holds both seats until stdin is
    # released. Force a two-slot control even on a memory-pressured host.
    env = {"HOME": str(home), "TMPDIR": str(home), "PATH": os.defpath, "AK_AUTO": "fixed"}
    (home / "Makefile").write_text(RECIPE, encoding="utf-8")
    subprocess.run([AK, "auto", "install", "--shell", "zsh", "--slots", "2"], cwd=home, env=env,
                   check=True, stdout=subprocess.DEVNULL, timeout=10)
    root = home / ".local/share/agentkernel/auto"
    env["PATH"] = str(root / "shims") + os.pathsep + env["PATH"]
    with ExitStack() as stack:
        def start(target, session):
            proc = stack.enter_context(subprocess.Popen(
                ["make", target], cwd=home, env={**env, session: "demo"},
                stdin=subprocess.PIPE, stdout=subprocess.PIPE))
            # Close stdin before Popen waits, including on interruption.
            stack.callback(proc.stdin.close)
            return proc

        build = start("build", "CODEX_THREAD_ID")
        running(build)
        test = start("test", "CLAUDE_CODE_SESSION_ID")
        running(test)
        check = start("check", "CODEX_THREAD_ID")
        queued(check, root / "enabled.json")
        if sys.stdout.isatty():
            time.sleep(1)
        finish(build)
        running(check)
        finish(test)
        finish(check)
    print("3/3 done")


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        with tempfile.TemporaryDirectory(prefix="ak-queue-") as tmp:
            demo(Path(tmp).resolve())
    except KeyboardInterrupt:
        sys.exit(130)
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        sys.exit(f"queue demo failed: {exc}")
