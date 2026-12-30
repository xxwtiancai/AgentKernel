"""Follow the README in a fresh source tree without using anyone's settings."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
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
            for item in ("packages/cli/cmd", "packages/cli/internal", "examples"):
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
            installed = run(["make", "auto-install"])
            self.assertIn("make -C examples check", installed)
            self.assertIn("make", installed.split("Tools: ", 1)[1].splitlines()[0].split(", "))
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

            # The private setup shown in both READMEs works without either
            # native agent. Exercise real Make, Go and Python processes.
            ak = "./bin/ak"
            run([ak, "auto", "install", "--no-hooks"])
            self.assertIn("AgentKernel active (local)", run(
                [ak, "agent", "--session", "review", "--", "sh", "-c", "make -C examples check"]))
            self.assertIn("agentkernel/packages/cli/internal/replay", run(
                [ak, "exec", "--session", "tests", "--", "go", "test", "./packages/cli/internal/replay"]))
            result = run([ak, "exec", "--session", "tools", "--", "python3", "-c",
                          'import os; print(os.environ["AK_AUTO_ACTIVE"])'])
            self.assertEqual(result.strip(), "1")
            state = json.loads(run([ak, "auto", "status", "--json"]))
            self.assertTrue(state["adaptive"])
            self.assertEqual((state["shell"], state["busy"], state["waiting"]), ("none", 0, 0))
            run([ak, "auto", "uninstall"])
            self.assertFalse((home / ".local/share/agentkernel/auto").exists())
            self.assertEqual({p: p.read_bytes() for p in original}, original)

            # Use normal client names after the README one-step setup.
            tools = work / "agents"
            tools.mkdir()
            for name in ("claude", "codex"):
                exe = tools / name
                exe.write_text("#!/bin/sh\nexec make -C examples check\n")
                exe.chmod(0o700)
            clients = dict(env, PATH=f"{tools}:{env['PATH']}")
            run(["make", "connect"], clients)
            connected = json.loads(run([ak, "auto", "status", "--json"]))
            self.assertTrue({"claude", "codex"}.issubset(connected["launchers"]))
            for name in ("claude", "codex"):
                output = run(["/bin/sh", "-c", '. "$HOME/.zshrc"; exec "$1"', "shell", name], clients)
                self.assertIn("AgentKernel active (local)", output)
            run(["make", "auto-uninstall"], clients)
            self.assertFalse((home / ".zshrc").exists())
            self.assertFalse((home / ".local/share/agentkernel/auto").exists())
            self.assertEqual({p: p.read_bytes() for p in original}, original)

            # Bash receives BASH_ENV from the generated Codex settings. Check
            # that a pre-existing config survives setup, use and removal.
            bash = dict(env, SHELL="/bin/bash")
            config = home / ".codex/config.toml"
            config.parent.mkdir(exist_ok=True)
            config.write_text("[shell_environment_policy.set]\nKEEP = 'original'\n")
            original[config] = config.read_bytes()
            run(["make", "auto-install"], bash)
            startup = home / ".local/share/agentkernel/auto/bash-env.sh"
            self.assertIn(f'BASH_ENV = "{startup}"', config.read_text())
            routed = dict(bash, CODEX_THREAD_ID="sample", BASH_ENV=str(startup))
            self.assertIn("AgentKernel active (local)",
                          run(["/bin/bash", "-c", 'exec "$@"', "agent", *PROBE], routed))
            run(["make", "auto-uninstall"], bash)
            self.assertFalse(startup.parent.exists())
            self.assertEqual({p: p.read_bytes() for p in original}, original)

    def test_published_instructions_use_the_tested_commands(self):
        for name in ("README.md", "README.zh-CN.md", "docs/guides/agents.md", "docs/guides/agents.zh-CN.md"):
            with self.subTest(document=name):
                text = (ROOT / name).read_text(encoding="utf-8")
                for command in ("make connect", "make auto-install", " ".join(PROBE), "make auto-uninstall",
                                "AgentKernel active (local)", "./bin/ak auto install --no-hooks",
                                "./bin/ak agent --session review", "./bin/ak exec --session tests",
                                "./bin/ak auto status --json"):
                    self.assertIn(command, text)
