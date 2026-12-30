"""Build the AgentKernel pool in an isolated copy of the pinned Go module."""

import argparse
import base64
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODULE = "github.com/shreeve/ripsaw@v0.5.7"
SUM = "h1:JT53W4cHdYGk0p6JOL5O0VxbTM+R0NCeVAddfmnpaxQ="
GO = os.environ.get("GO", "go")


def unpack(archive, dest):
    # Verify the actual archives, even when using an existing module cache.
    # https://pkg.go.dev/golang.org/x/mod/sumdb/dirhash#Hash1
    digest = hashlib.sha256()
    with zipfile.ZipFile(archive) as z:
        for name in sorted(z.namelist()):
            if "\n" in name or not name.startswith(MODULE + "/") or ".." in Path(name).parts:
                raise ValueError("unexpected upstream archive path")
            digest.update(f"{hashlib.sha256(z.read(name)).hexdigest()}  {name}\n".encode())
        if "h1:" + base64.b64encode(digest.digest()).decode() != SUM:
            raise ValueError("Ripsaw module checksum mismatch")
        z.extractall(dest)
    return dest / MODULE


def build(out, test, race):
    env = dict(os.environ, GOWORK="off")
    info = json.loads(subprocess.check_output([GO, "mod", "download", "-json", MODULE], env=env))
    if info["Sum"] != SUM:
        raise ValueError("wrong Ripsaw module version or digest")
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="ak-build-") as directory:
        src = unpack(info["Zip"], Path(directory))

        def run(*command):
            subprocess.run(command, cwd=src, check=True, env=dict(env, GOPROXY="off"))

        run("git", "apply", "--no-index", "--unidiff-zero", str(HERE / "ripsaw.patch"))
        for subdir, target in [("_server", "cmd/ripsaw"), ("_policy", "internal/pool")]:
            for path in sorted((HERE / subdir).glob("*.go")):
                shutil.copyfile(path, src / target / path.name)
        (src / "internal/identity").mkdir()
        shutil.copyfile(HERE.parent / "internal/identity/identity.go", src / "internal/identity/identity.go")
        if test:
            run(GO, "vet", "-tags=akpool", "./internal/pool", "./cmd/ripsaw")
            run(GO, "test", "-tags=akpool", "-count=1", "./internal/pool")
            run(GO, "test", "-tags=akpool", "-count=1", "-run", "^TestAK", "./cmd/ripsaw")
        if race:
            run(GO, "test", "-tags=akpool", "-count=1", "-race", "-run", "^TestAK",
                "./internal/pool", "./cmd/ripsaw")
        run(GO, "build", "-trimpath", "-buildvcs=false", "-tags=akpool",
            "-ldflags=-X main.releaseTag=akpool-v1", "-o", str(out), "./cmd/ripsaw")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("bin/ak-pool"))
    parser.add_argument("--test", action="store_true")
    parser.add_argument("--race", action="store_true", help="race-check both patched packages")
    args = parser.parse_args()
    build(args.out.absolute(), args.test, args.race)
