"""Check shared execution using two real agent shell runners, offline."""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import benchmark
import compare

CLIENT = Path(__file__).with_name("agent-client.mjs").resolve()


def private_server(tools, env):
    if "pool" not in tools:
        return benchmark.server(tools, env)
    flags = [f for f in benchmark.SERVE if not f.startswith("--sample=")]
    flags.extend(["--sample=100ms", "--ak-interactive=true", "--ak-nice=8"])
    profile = {"server": "pool", "host_idle": True, "max_live": 2, "cpus": 2,
               "sample_ms": 100, "serve_flags": flags}
    return compare.server(profile, tools, env)


def wait_for(predicate, description):
    end = time.monotonic() + 10
    while time.monotonic() < end:
        value = predicate()
        if value:
            return value
        time.sleep(0.04)
    raise RuntimeError(f"timed out waiting for {description}")


def exercise(tools, clients, holder):
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="ak-agents-") as tmp:
        work = Path(tmp)
        env = {"HOME": tmp, "TMPDIR": tmp, "RIPSAW_HOME": tmp, "AK_RIPSAW": tools["ripsaw"],
               "PATH": str(Path(tools["ak"]).parent) + os.pathsep + os.defpath, "SHELL": "/bin/bash"}
        children = []

        def launch(name, role):
            proc = subprocess.Popen([*clients[name], CLIENT, name, tools[name], role], cwd=work,
                                    env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, text=True)
            children.append(proc)
            return proc

        def result(child):
            out, err = child.communicate(timeout=10)
            if child.returncode:
                raise RuntimeError(f"agent runner exited {child.returncode}: {err[-1000:]}")
            return json.loads(out)

        def ak(*args):
            return json.loads(subprocess.check_output([tools["ak"], *args, "--json"], cwd=work,
                                                      env=env, timeout=10))

        def waiting():
            path = work / "waiter.id"
            if not path.exists() or not path.read_text().endswith("\n"):
                return None
            waiter_id = path.read_text().strip()
            status = ak("status")
            return next((row for row in status["runs"]
                         if row["id"] == waiter_id and row["state"] == "waiting"), None)

        with private_server(tools, env) as (_, pool):
            try:
                a = launch(holder, "holder")
                wait_for((work / "ready").exists, "holder in the pool")
                b = launch("qwen" if holder == "pi" else "pi", "waiter")
                queued = wait_for(waiting, "peer blocked on the shared resource")
                fingerprint = json.loads((work / "holder.pool").read_text())
                peer = json.loads((work / "waiter.pool").read_text())
                if (fingerprint != peer or fingerprint[1] != pool["pid"]
                        or fingerprint[2] != pool["pool_started_ms"]):
                    raise ValueError("agent pool identities differ")
                if queued.get("blocked_by") != "label limit":
                    raise ValueError("expected a label hold")
                receipt = ak("cancel", queued["id"])
                if receipt.get("state") != "cancelled" or receipt.get("started_ms"):
                    raise ValueError("queued cancellation could not be confirmed")
                waiter_result = result(b)
                live = ak("status")["runs"]
                if (len(live) != 1 or live[0]["state"] != "running"
                        or live[0]["id"] != (work / "holder.id").read_text().strip()):
                    raise ValueError("cancellation disturbed the holder")
                (work / "release").touch()
                holder_result = result(a)
                final = ak("status")
                if (work / "overlap").exists() or final["runs"] or final["pid"] != pool["pid"]:
                    raise ValueError("unexpected side effect or outstanding request")
                report = {"same_pool": True, "blocked_by": queued["blocked_by"],
                          "holder": holder_result, "waiter": waiter_result, "remaining": 0}
                if "pool" in tools:
                    if final.get("ak_inline_starts") != 2 or final["pool_version"] != "akpool-v1":
                        raise ValueError("missing one of the interactive launches")
                    report.update(attached_starts=2, pool=final["pool_version"])
                return report
            finally:
                (work / "release").touch()
                for child in children:
                    if child.poll() is None:
                        try:
                            child.communicate(timeout=4)
                        except subprocess.TimeoutExpired:
                            child.kill()
                            child.communicate()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pi", type=Path, required=True)
    parser.add_argument("--qwen", type=Path, required=True)
    parser.add_argument("--ak", default="bin/ak", type=Path)
    parser.add_argument("--ripsaw", default="bin/ripsaw", type=Path)
    parser.add_argument("--pool-binary", type=Path, help="require both clients to exercise interactive attachment")
    args = parser.parse_args()
    pi = args.pi.resolve() / "packages/coding-agent"
    qwen = args.qwen.resolve() / "packages/core"
    node = shutil.which("node")
    if not node or args.ak.name != "ak":
        parser.error("a recent Node and an executable named ak are required")
    clients = {"pi": [node, "--import", pi / "src/experimental/source-resolver.ts"], "qwen": [node]}
    tools = {"ak": str(args.ak.absolute()), "ripsaw": str(args.ripsaw.absolute()),
             "pi": pi / "src/core/tools/bash.ts",
             "qwen": qwen / "dist/src/services/shellExecutionService.js"}
    if args.pool_binary:
        tools["pool"] = str(args.pool_binary.absolute())
    versions = {key: json.loads((path / "package.json").read_text())["version"]
                for key, path in [("pi", pi), ("qwen", qwen)]}
    digests = {key: hashlib.sha256(Path(path).read_bytes()).hexdigest()
               for key, path in tools.items()}
    print(json.dumps({"versions": versions, "sha256": digests,
                      "checks": [exercise(tools, clients, name) for name in clients]}, indent=2))


if __name__ == "__main__":
    main()
