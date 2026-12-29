"""Verify each archive digest and exercise the native CLI with both local pools."""

import argparse
import json
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from pathlib import Path

import package


def verify_manifest(directory, version):
    actual = package.checksums(directory, version).splitlines()
    expected = (directory / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
    source = directory / f"AgentKernel-{version}-source.tar.gz"
    if any(line.endswith("  " + source.name) for line in expected):
        actual.append(package.checksum(source))
    if sorted(actual) != sorted(expected):
        raise ValueError("release manifest differs from the expected archives")


def contents(archive, *, runtime=False):
    # Materialize only known paths, never arbitrary links or member names. Check
    # every source byte against this checkout before running the packaged recipe.
    prefix = archive.name.removesuffix(".tar.gz") + "/"
    sources = package.sources()
    programs = package.PROGRAMS if runtime else ("ak",)
    files = {}
    with tarfile.open(archive, "r:gz") as tar:
        for member in tar:
            name = member.name.removeprefix(prefix)
            if (name == member.name or not member.isfile() or name in files
                    or (name not in programs and name not in sources)):
                raise ValueError(f"unsafe or unexpected member {member.name!r}")
            if member.mode != (0o755 if name in programs else 0o644):
                raise ValueError(f"invalid mode for {name}")
            files[name] = tar.extractfile(member).read()
    if not all(name in files for name in programs) or any(files.get(n) != src.read_bytes() for n, src in sources.items()):
        raise ValueError("missing executable or changed archive sources")
    return files


def exercise(ak, backend, home, optimized, *, bundled=False):
    home.mkdir(mode=0o700)
    env = {"HOME": str(home), "TMPDIR": str(home), "PATH": os.defpath,
           "RIPSAW_HOME": str(home)}
    if not bundled:
        env["AK_RIPSAW"] = str(backend)

    def invoke(*args, code=0):
        result = subprocess.run([ak, *args], cwd=home, env=env, stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, check=False, timeout=20)
        if result.returncode != code:
            raise RuntimeError(f"ak {args[0]} returned {result.returncode}, expected {code}")
        return result.stdout

    # Check the same Make target from the unpacked CLI and runtime before
    # either server starts. Source only the fresh temporary agent profile.
    if not optimized:
        invoke("auto", "install", "--shell", "zsh")
        try:
            probe = subprocess.run(
                ["/bin/sh", "-c", '. "$HOME/.zshenv" && exec make -C examples check'],
                env={**env, "CODEX_THREAD_ID": "archive-probe"}, cwd=ak.parent,
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, timeout=15, check=True)
            if b"AgentKernel active (local)" not in probe.stdout.splitlines():
                raise ValueError("packaged check did not use the local queue")
        finally:
            invoke("auto", "uninstall")
        if (home / ".zshenv").exists() or (home / ".local/share/agentkernel/auto").exists():
            raise ValueError("packaged check left an installation behind")
        print("Verified automatic routing from the unpacked", "runtime" if bundled else "CLI")
        invoke("auto", "install", "--no-hooks", "--slots", "1")
        try:
            state = json.loads(invoke("auto", "status", "--json"))
            if state["shell"] != "none" or state["busy"] or state["waiting"] or state["slots"] != 1:
                raise ValueError("packaged private queue is not idle")
            agent = home / "sample-agent"
            agent.write_text('#!/bin/sh\nexec make -C "$1" check\n')
            agent.chmod(0o700)
            env["PATH"] = str(home) + os.pathsep + os.defpath
            invoke("connect", "--no-hooks", "sample-agent")
            launch = json.loads(invoke("auto", "status", "--json"))["launchers"]["sample-agent"]
            probe = subprocess.check_output([launch, str(ak.parent / "examples")], env=env,
                                            cwd=home, timeout=15)
            if b"AgentKernel active (local)" not in probe.splitlines():
                raise ValueError("packaged connection did not route make")
            invoke("disconnect", "sample-agent")
            if Path(launch).exists():
                raise ValueError("disconnected launcher left behind")
            agent.unlink()
            env["PATH"] = os.defpath
            output = invoke("agent", "--session", "review", "--", "sh", "-c",
                            'make -C "$1" check', "sh", str(ak.parent / "examples"))
            if b"AgentKernel active (local)" not in output.splitlines():
                raise ValueError("packaged launcher did not route make")
            if invoke("exec", "--session", "tools", "--", "printf", "%s", "a b") != b"a b":
                raise ValueError("packaged command changed argv")
        finally:
            invoke("auto", "uninstall")
        if any((home / name).exists() for name in (".local", ".zshenv", ".zprofile", ".claude", ".codex")):
            raise ValueError("private queue left settings or installation files")
        print("Verified private launchers and clean teardown")

    doctor = json.loads(invoke("doctor", "--json"))
    if (not doctor["ready"] or doctor["pool"]["running"]
            or doctor["optimized_server_installed"] != (bundled or optimized)):
        raise ValueError("expected a compatible, idle private pool")
    cmd = [ak if optimized else backend, "serve", "--cpus=2", "--max=2", "--sample=50ms",
           "--disk=observe", "--host-idle=true", "--cgroup=off", "--idle=30s"]
    server = subprocess.Popen(cmd, cwd=home, env=env, stdin=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 10
        while not json.loads(invoke("status", "--json"))["running"]:
            if server.poll() is not None or time.monotonic() >= deadline:
                raise RuntimeError("private server failed to start")
            time.sleep(0.05)
        invoke("run", "--trust-pool", "--session", "root", "--group-by", "session",
               "--", "/usr/bin/true")
        output = invoke("run", "--trust-pool", "--lock", "test", "--timeout", "5s",
                        "--", "/bin/sh", "-c", 'printf "%s" "$1"; exit 37',
                        "smoke", "two words", code=37)
        status = json.loads(invoke("status", "--json"))
        if (output != b"two words" or status["runs"] or status["pid"] != server.pid
                or status["pool_id"] != doctor["pool"]["pool_id"]):
            raise ValueError("unexpected foreground streams or pool lifecycle")
        if optimized:
            if (status["pool_version"] != "akpool-v1" or status["ak_profile"] != "balanced"
                    or status["ak_inline_starts"] < 1):
                raise ValueError("optimized execution was not exercised")
        elif status["pool_version"] != doctor["pool"]["client_version"]:
            raise ValueError("unexpected stock backend")
    finally:
        if server.poll() is None:
            try:
                subprocess.run([backend, "stop"], env=env, cwd=home, check=True, timeout=5)
                if server.wait(timeout=5):
                    raise RuntimeError("private server failed to drain")
            finally:
                if server.poll() is None:
                    server.kill()
                    server.wait()


def materialize(root, files):
    for name, data in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        path.chmod(0o755 if name in package.PROGRAMS else 0o644)


def bundle(directory, version, target, root, backend):
    """Stage only the binaries just exercised, then test sibling lookup from scratch."""
    dest = directory / "native" / target
    dest.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(backend, root / "ripsaw")
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        archive = Path(tmp) / f"AgentKernel_{version}_{target}.tar.gz"
        package.archive(archive, root / "ak", backends=root)
        files = contents(archive, runtime=True)
        if any(files[name] != (root / name).read_bytes() for name in package.PROGRAMS):
            raise ValueError("runtime differs from the tested executables")
        unpacked = root / "runtime"
        materialize(unpacked, files)
        for mode, optimized in (("portable-stock", False), ("portable-pool", True)):
            exercise(unpacked / "ak", unpacked / "ripsaw", root / mode, optimized, bundled=True)
        sums = Path(tmp) / "SHA256SUMS"
        sums.write_text(package.checksum(archive) + "\n", encoding="utf-8")
        archive.replace(dest / archive.name)
        sums.replace(dest / sums.name)
    print(f"Verified ready-to-run runtime in {dest}")


def smoke(directory, version, backend, *, build_bundle=False):
    package.validate(version)
    verify_manifest(directory, version)
    os_name = platform.system().lower()
    arch = {"x86_64": "amd64", "aarch64": "arm64"}.get(platform.machine(), platform.machine())
    files = contents(directory / f"ak_{version}_{os_name}_{arch}.tar.gz")
    with tempfile.TemporaryDirectory(prefix="ak-smoke-", dir="/tmp") as tmp:
        root = Path(tmp)
        materialize(root, files)
        ak = root / "ak"
        banner = subprocess.check_output([ak, "version"], cwd=root, timeout=5)
        if not banner.startswith(f"ak {version} ({os_name}/{arch})".encode()):
            raise ValueError("wrong binary version or target")
        report = json.loads(subprocess.check_output(
            [ak, "replay", "examples/replay/mixed.json"], cwd=root, timeout=5))
        if ([s["id"] for s in report["starts"]] != ["a", "b", "d", "c"]
                or report["starts"][1]["option"]["workers"] != 3
                or report["remaining"] != {"cpu": 3, "mem_gib": 2}):
            raise ValueError("archive replay produced an unexpected admission decision")
        exercise(ak, backend, root / "stock", False)
        subprocess.run([sys.executable, "pool/build.py", "--out", root / "ak-pool"],
                       cwd=root, check=True, timeout=300)
        exercise(ak, backend, root / "optimized", True)
        if build_bundle:
            bundle(directory, version, f"{os_name}_{arch}", root, backend)
    print(f"Verified all hashes and native {os_name}/{arch} smoke for {version}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version")
    parser.add_argument("--directory", type=Path, default=package.ROOT / "dist")
    parser.add_argument("--backend", type=Path, default=package.ROOT / "bin/ripsaw")
    parser.add_argument("--bundle", action="store_true", help="stage and verify the native three-program archive")
    args = parser.parse_args()
    smoke(args.directory, args.version, args.backend.resolve(strict=True), build_bundle=args.bundle)
