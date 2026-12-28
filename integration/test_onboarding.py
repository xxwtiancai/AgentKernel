"""Follow the README in a fresh source tree without using anyone's settings."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROBE = ["make", "-C", "examples", "check"]


class FirstRunTests(unittest.TestCase):
    def test_setup_probe_and_removal_without_demo(self):
        with tempfile.TemporaryDirectory(prefix="ak-start-") as tmp:
            work = Path(tmp)
            home = work / "home"
            home.mkdir(mode=0o700)
            project = work / "AgentKernel"
            project.mkdir()
            for item in ("go.mod", "Makefile"):
                shutil.copyfile(ROOT / item, project / item)
            for item in ("cmd", "internal", "examples"):
                shutil.copytree(ROOT / item, project / item)
            env = {"HOME": str(home), "PATH": os.environ["PATH"], "SHELL": "/bin/zsh",
                   "GOCACHE": os.environ.get("GOCACHE", str(work / "go-cache")),
                   "GOTOOLCHAIN": "local", "GOPATH": str(work / "go")}
            profile = home / ".zshenv"
            settings = home / ".claude/settings.json"
            settings.parent.mkdir()
            settings.write_text('{"hooks":{"SessionStart":[]},"sandbox":{"enabled":true}}')
            profile.write_text("# existing settings\n")
            original = {p: p.read_bytes() for p in (profile, settings)}

            def run(args, context=env, *, success=True):
                result = subprocess.run(args, cwd=project, env=context, capture_output=True,
                                        text=True, timeout=120, check=False)
                self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
                return result.stdout + result.stderr

            help_text = run(["make", "help"])
            self.assertIn("make auto-install", help_text)
            self.assertIn("make auto-uninstall", help_text)
            self.assertFalse((project / "bin/ak").exists())
            self.assertIn("make -C examples check", run(["make", "auto-install"]))
            self.assertIn("AgentKernel inactive", run(PROBE, success=False))
            hook = json.loads(settings.read_text())["hooks"]["SessionStart"][0]["hooks"][0]
            session = work / "session.sh"
            run(["/bin/sh", "-c", hook["command"]], dict(env, CLAUDE_ENV_FILE=str(session)))
            for source, marker in ((profile, "CODEX_THREAD_ID"), (session, "CLAUDE_CODE_SESSION_ID")):
                with self.subTest(marker=marker):
                    agent = {**env, marker: "sample"}
                    agent["PATH"] = run(["/bin/sh", "-c", '. "$1"; printf %s "$PATH"',
                                         "agent", str(source)], agent)
                    self.assertIn("AgentKernel active (local)", run(PROBE, agent))
                    self.assertIn("AgentKernel inactive", run(PROBE, dict(agent, AK_AUTO="0"),
                                                               success=False))

            run(["make", "auto-uninstall"])
            self.assertFalse((home / ".local/share/agentkernel/auto").exists())
            self.assertEqual({p: p.read_bytes() for p in original}, original)
            self.assertIn("AgentKernel inactive", run(PROBE, success=False))
