"""Create reproducible, local-only archives. The execution backend is separate."""

import argparse
import gzip
import hashlib
import io
import os
import re
import subprocess
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLATFORMS = ("darwin", "linux")
ARCHITECTURES = ("amd64", "arm64")
PROGRAMS = ("ak", "ak-pool", "ripsaw")


def validate(version):
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9][A-Za-z0-9.-]*)?", version):
        raise ValueError("use VERSION=vX.Y.Z or a prerelease such as v0.1.0-rc.1")


def sources():
    """List all non-executable assets, including the portable pool build recipe."""
    files = {"README.md": ROOT / "scripts/BINARY_README.md.in"}
    for name in ("LICENSE", "SECURITY.md", "THIRD_PARTY_NOTICES.md", "licenses/Go.txt", "licenses/orca-MIT.txt",
                 "licenses/Paseo-Apache-2.0.txt", "docs/operations.md", "docs/replay.md",
                 "docs/adapters.md", "examples/Makefile"):
        files[name] = ROOT / name
    # The standalone pool rebuild uses the same paths in existing archives.
    cli = ROOT / "packages/cli"
    for name in ("pool/build.py", "pool/ripsaw.patch", "internal/identity/identity.go"):
        files[name] = cli / name
    for folder in ("pool/_server", "pool/_policy"):
        paths = list((cli / folder).glob("*.go"))
        if not paths:
            raise ValueError(f"missing pool sources in {folder}")
        for path in paths:
            files[str(path.relative_to(cli))] = path
    for name in ("mixed", "fanout", "lookahead", "low-pressure"):
        trace = f"examples/replay/{name}.json"
        files[trace] = ROOT / trace
    for path in files.values():
        if path.is_symlink() or not path.is_file() or ROOT not in path.resolve().parents:
            raise ValueError(f"expected a regular file inside the checkout: {path}")
    return files


def archive(path, binary, *, backends=None):
    files = dict(sources(), ak=binary)
    if backends is not None:
        files.update({name: backends / name for name in PROGRAMS if name != "ak"})
    prefix = path.name.removesuffix(".tar.gz")
    with (path.open("wb") as raw,
          gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0) as gz,
          tarfile.open(fileobj=gz, mode="w|", format=tarfile.USTAR_FORMAT) as tar):
        for name, source in sorted(files.items()):
            data = source.read_bytes()
            entry = tarfile.TarInfo(f"{prefix}/{name}")
            entry.size = len(data)
            entry.mode = 0o755 if name in PROGRAMS else 0o644
            tar.addfile(entry, io.BytesIO(data))


def targets(version):
    for system in PLATFORMS:
        for arch in ARCHITECTURES:
            yield system, arch, f"ak_{version}_{system}_{arch}.tar.gz"


def checksum(path):
    return f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}"


def checksums(directory, version):
    return "".join(checksum(directory / name) + "\n" for _, _, name in targets(version))


def build(directory, version):
    binary = directory / "ak"
    for system, arch, name in targets(version):
        env = dict(os.environ, GOOS=system, GOARCH=arch, CGO_ENABLED="0")
        subprocess.run(
            [env.get("GO", "go"), "build", "-trimpath", "-buildvcs=false",
             "-ldflags", f"-s -w -X main.version={version}", "-o", binary, "./packages/cli/cmd/ak"],
            check=True, cwd=ROOT, env=env)
        archive(directory / name, binary)
    return checksums(directory, version)


def main(version, repeat=False, *, directory=None):
    validate(version)
    dest = (directory or ROOT / "dist").resolve()
    dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        work = Path(tmp)
        manifest = build(work, version)
        if repeat:
            with tempfile.TemporaryDirectory(dir=dest) as second:
                if build(Path(second), version) != manifest:
                    raise ValueError("release archives differ across two builds")
        (work / "SHA256SUMS").write_text(manifest, encoding="utf-8")
        for _, _, name in targets(version):
            (work / name).replace(dest / name)
        (work / "SHA256SUMS").replace(dest / "SHA256SUMS")
        print(manifest, end="")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version")
    parser.add_argument("--directory", type=Path, default=ROOT / "dist")
    parser.add_argument("--repeat", action="store_true", help="compare two builds before writing dist")
    args = parser.parse_args()
    try:
        main(args.version, args.repeat, directory=args.directory)
    except ValueError as error:
        raise SystemExit(str(error)) from error
