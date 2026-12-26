"""Create reproducible, local-only archives. The execution backend is separate."""

import gzip
import hashlib
import io
import os
import re
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLATFORMS = ("darwin", "linux")
ARCHITECTURES = ("amd64", "arm64")


def validate(version):
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9][A-Za-z0-9.-]*)?", version):
        raise ValueError("use VERSION=vX.Y.Z or a prerelease such as v0.1.0-rc.1")


def archive(path, binary):
    files = {"ak": binary, "README.md": ROOT / "scripts/BINARY_README.md.in"}
    for name in ("LICENSE", "SECURITY.md", "THIRD_PARTY_NOTICES.md",
                 "docs/operations.md", "docs/replay.md", "docs/adapters.md"):
        files[name] = ROOT / name
    for name in ("mixed", "fanout", "lookahead", "low-pressure"):
        trace = f"examples/replay/{name}.json"
        files[trace] = ROOT / trace
    prefix = path.name.removesuffix(".tar.gz")
    with (path.open("wb") as raw,
          gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0) as gz,
          tarfile.open(fileobj=gz, mode="w|", format=tarfile.USTAR_FORMAT) as tar):
        for name, source in sorted(files.items()):
            data = source.read_bytes()
            entry = tarfile.TarInfo(f"{prefix}/{name}")
            entry.size = len(data)
            entry.mode = 0o755 if name == "ak" else 0o644
            tar.addfile(entry, io.BytesIO(data))


def main(version):
    validate(version)
    dest = ROOT / "dist"
    dest.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        checksums = []
        work = Path(tmp)
        binary = work / "ak"
        for system in PLATFORMS:
            for arch in ARCHITECTURES:
                env = dict(os.environ, GOOS=system, GOARCH=arch, CGO_ENABLED="0")
                subprocess.run(
                    [env.get("GO", "go"), "build", "-trimpath", "-buildvcs=false",
                     "-ldflags", f"-s -w -X main.version={version}", "-o", binary, "./cmd/ak"],
                    check=True, cwd=ROOT, env=env)
                name = f"ak_{version}_{system}_{arch}.tar.gz"
                archive(work / name, binary)
                digest = hashlib.sha256((work / name).read_bytes()).hexdigest()
                checksums.append(f"{digest}  {name}\n")
        (work / "SHA256SUMS").write_text("".join(checksums), encoding="utf-8")
        for item in sorted(work.glob("*.tar.gz")):
            item.replace(dest / item.name)
        (work / "SHA256SUMS").replace(dest / "SHA256SUMS")
        print("".join(checksums), end="")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: python3 scripts/package.py vX.Y.Z")
    try:
        main(sys.argv[1])
    except ValueError as error:
        raise SystemExit(str(error)) from error
