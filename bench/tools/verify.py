"""Observe the two adapters on real tools in one private, bounded pool."""

import argparse
import json
import os
import platform
import shutil
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
SERVE = ("serve", "--cpus=4", "--max=2", "--sample=50ms", "--disk=observe",
         "--host-idle=false", "--idle=2m", "--cgroup=off")


def resolve(name):
    path = shutil.which(name)
    if not path:
        raise SystemExit(f"missing {name}")
    return os.path.abspath(path)  # preserve multicall executable names


def output(cmd, env, cwd, timeout=10):
    return subprocess.check_output(cmd, env=env, cwd=cwd, text=True, timeout=timeout).strip()


def make_cargo(dir_):
    (dir_ / "Cargo.toml").write_text('[workspace]\nmembers=["unit*"]\nresolver="2"\n')
    for i in range(6):
        crate = dir_ / f"unit{i}"
        (crate / "src").mkdir(parents=True)
        (crate / "Cargo.toml").write_text(
            f'[package]\nname="unit{i}"\nversion="0.0.1"\nedition="2021"\n')
        (crate / "src/lib.rs").write_text(f"pub const VALUE: u32 = {i};\n")
        shutil.copyfile(HERE / "build.rs", crate / "build.rs")


def measure(samples, job, expected, tool):
    if len(samples) != 6 or any(s["run"] != job or s["end"] <= s["start"] for s in samples):
        raise ValueError("missing, inconsistent or duplicate samples")
    events = sorted((s[key], delta) for s in samples for key, delta in (("start", 1), ("end", -1)))
    level = peak = 0
    for _, change in events:
        level += change
        peak = max(peak, level)
    if level != 0 or not 1 <= peak <= expected:
        raise ValueError(f"observed {peak} concurrent jobs, authorized {expected}")
    processes = len({s["pid"] for s in samples})
    if tool == "playwright":
        if processes != expected or any(s["workers"] != expected for s in samples):
            raise ValueError("Playwright did not use the requested workers")
    elif not all(s["jobserver"] for s in samples):
        raise ValueError("missing jobserver in Cargo build script")
    start = events[0][0]
    return {"peak_overlap": peak, "distinct_processes": processes,
            "intervals_ms": sorted([[round((s[k] - start) / 1e6, 3) for k in ("start", "end")]
                                    for s in samples])}


def pair_window(receipts):
    a, b = receipts
    start = max(a["started_ms"], b["started_ms"])
    overlap = min(a["ended_ms"], b["ended_ms"]) - start
    if a["job_id"] == b["job_id"] or overlap <= 0:
        raise ValueError("two distinct overlapping runs were not observed")
    return {"launch_skew_ms": abs(a["started_ms"] - b["started_ms"]), "overlap_ms": overlap}


def check(tool, native, expected, tools, env, home, barrier=None):
    kind = "mixed" if barrier else "explicit" if native else "adapter"
    key = f"{tool}-{kind}-{expected}"
    work = home / key
    logs = work / "samples"
    logs.mkdir(parents=True)
    env = dict(env, AK_SAMPLES=str(logs))
    program = tools[tool]
    version = output([program, "--version"], env, work)
    if tool == "cargo":
        make_cargo(work)
        flags = ["--cargo-jobs", str(2 if native else expected)]
        command = [program, "build", "--workspace", "--offline", "--quiet"]
        if native:
            command.append("-j1")
        mode = "jobserver"
    else:
        shutil.copyfile(HERE / "workers.spec.cjs", work / "workers.spec.cjs")
        flags = ["--workers", str(2 if native else expected)]
        command = [program, "test", "--reporter=dot"]
        if native:
            command.append("--workers=1")
        mode = "workers"
    launch = [tools["ak"], "run", "--trust-pool", "--session", key, "--project", "tools",
              "--id-file", "request", "--timeout", "60s", "--tool-version", version,
              *flags, "--", *command]
    if barrier:
        barrier.wait(timeout=20)
    start = time.monotonic()
    result = subprocess.run(launch, check=False, cwd=work, env=env, capture_output=True, timeout=70)
    elapsed = round((time.monotonic() - start) * 1000, 3)
    if result.returncode:
        raise RuntimeError(f"{key} exited {result.returncode}\n" +
                           (result.stderr + result.stdout).decode(errors="replace")[-2000:])
    request = (work / "request").read_text().strip()
    deadline = time.monotonic() + 3
    while True:
        try:
            receipt = json.loads(output([tools["ak"], "why", "--json", request], env, work))
            if receipt.get("exit_code") == 0:
                break
        except subprocess.CalledProcessError:
            pass
        if time.monotonic() > deadline:
            raise RuntimeError("no successful terminal receipt")
        time.sleep(0.05)
    if receipt["mode"] != ("preserve" if native else mode) or (
            not native and receipt["limit"] != expected):
        raise ValueError("control mode differs from the expected plan")
    samples = [json.loads(path.read_text()) for path in logs.glob("*.json")]
    metrics = {"scenario": key, "tool_version": version, "mode": receipt["mode"],
               "elapsed_ms": elapsed, "queue_ms": receipt["queue_ms"], "exit": result.returncode,
               "memory_peak_bytes": receipt.get("memory_peak_bytes"),
               **measure(samples, receipt["job_id"], expected, tool)}
    return metrics, receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("ak", "ripsaw", "cargo", "playwright"):
        parser.add_argument("--" + name, default=name)
    parser.add_argument("--browser", help="optional trusted local Chromium executable")
    parser.add_argument("--pool-binary", help="test this optimized server using the pinned stock client for compatibility")
    args = parser.parse_args()
    tools = {k: resolve(getattr(args, k)) for k in ("ak", "ripsaw", "cargo", "playwright")}
    module = Path(tools["playwright"]).resolve().parent
    if json.loads((module / "package.json").read_text())["name"] != "@playwright/test":
        raise SystemExit("--playwright must resolve to @playwright/test/cli.js")
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="ak-tools-") as tmp:
        home = Path(tmp)
        env = {"PATH": os.path.dirname(tools["cargo"]) + os.pathsep + os.environ["PATH"],
               "RUSTUP_HOME": os.environ.get("RUSTUP_HOME", str(Path.home() / ".rustup")),
               "HOME": tmp, "TMPDIR": tmp, "CARGO_HOME": str(home / "cargo"),
               "RIPSAW_HOME": tmp, "AK_RIPSAW": tools["ripsaw"], "AK_PW_MODULE": str(module)}
        if args.browser:
            env["AK_BROWSER"] = resolve(args.browser)
        server_bin = resolve(args.pool_binary) if args.pool_binary else tools["ripsaw"]
        server = subprocess.Popen([server_bin, *SERVE], env=env, cwd=tmp,
                                  stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
        try:
            deadline = time.monotonic() + 5
            while True:
                pool = json.loads(output([tools["ak"], "status", "--json"], env, tmp))
                if pool.get("pid") == server.pid:
                    break
                if server.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError("private pool did not start")
                time.sleep(0.05)
            report = {"platform": platform.system(), "arch": platform.machine(),
                      "pool": pool["pool_version"], "node": output(["node", "--version"], env, tmp),
                      "browser": output([env["AK_BROWSER"], "--version"], env, tmp) if args.browser else None,
                      "serve": list(SERVE), "checks": []}
            for tool in ("cargo", "playwright"):
                for native, expected in ((False, 1), (False, 2), (True, 1)):
                    metrics, _ = check(tool, native, expected, tools, env, home)
                    report["checks"].append(metrics)
            barrier = threading.Barrier(2)
            with ThreadPoolExecutor(2) as workers:
                pair = [workers.submit(check, tool, False, 2, tools, env, home, barrier)
                        for tool in ("cargo", "playwright")]
                checks, receipts = zip(*(job.result() for job in pair))
            if server.poll() is not None:
                raise RuntimeError("private pool changed during verification")
            final = json.loads(output([tools["ak"], "status", "--json"], env, tmp))
            if final["pid"] != server.pid or final["pool_started_ms"] != pool["pool_started_ms"]:
                raise RuntimeError("verification changed pools")
            if args.pool_binary:
                # The two adaptive Cargo builds and the mixed Cargo build
                # need jobserver descriptors. The other five use attachment.
                if final["pool_version"] != "akpool-v1" or final.get("ak_inline_starts") != 5:
                    raise RuntimeError("wrong backend or unexpected launch routes")
                report["attached_starts"] = final["ak_inline_starts"]
            report["checks"].extend(checks)
            report["mixed"] = pair_window(receipts)
            print(json.dumps(report, indent=2))
        finally:
            if server.poll() is None:
                try:
                    output([tools["ripsaw"], "stop"], env, tmp)
                    server.wait(timeout=4)
                except (subprocess.SubprocessError, OSError):
                    server.kill()
                    server.wait()


if __name__ == "__main__":
    main()
