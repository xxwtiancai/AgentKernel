"""Exercise multiple CLI entry points with isolated homes and instrumented clients."""

import json
from pathlib import Path
import select
import shutil
import subprocess
import tempfile
import time
import unittest

AK = str(Path(__file__).resolve().parents[1] / "bin/ak")
CLIENT = r"""#!/bin/sh
printf '%s\n' "${AK_AGENT_SESSION:-outside}"
printf '%s\0' "$@"
go test
"""
TOOL = r"""#!/bin/sh
printf '%s\n' "${AK_AUTO_ACTIVE:-outside}"
if [ -n "${HOLD:-}" ]; then read -r release; fi
"""


class ConnectTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="ak agents ' ")
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.root = self.home / ".local/share/agentkernel/auto"
        self.bin = self.home / "bin"
        self.bin.mkdir()
        self.env = dict(PATH=f"{self.bin}:/usr/bin:/bin", SHELL="/bin/bash",
                        HOME=tmp.name, AK_AUTO_TRACE="1")
        for name in ("codex", "claude", "opencode", "copilot", "gemini", "cursor-agent", "other-cli", "go"):
            path = self.bin / name
            path.write_text(TOOL if name == "go" else CLIENT)
            path.chmod(0o700)

    def call(self, *args, env=None, code=0):
        result = subprocess.run([AK, *args], env=env or self.env, text=True, cwd=self.home,
                                capture_output=True, timeout=10)
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        return result.stdout

    def status(self):
        return json.loads(self.call("auto", "status", "--json"))

    def shell(self, line, shell="bash"):
        rc = self.home / f".{shell}rc"
        return subprocess.run([shell, "-c", '. "$1"; shift; ' + line, "test", rc],
                              cwd=self.home, env=self.env, check=True, capture_output=True,
                              text=True, timeout=8)

    def test_auto_discovery_and_repeatable_activation(self):
        self.call("connect", "--dry-run")
        self.assertFalse((self.home / ".local").exists())
        self.assertFalse((self.home / ".bashrc").exists())
        self.call("connect")
        state = self.status()
        self.assertEqual(set(state["launchers"]), {"codex", "claude", "opencode", "copilot",
                                                   "gemini", "cursor-agent"})
        self.assertEqual(state["launcher_shell"], "bash")
        ids = set()
        for name in (*state["launchers"], "codex"):
            with self.subTest(client=name):
                result = self.shell(name + " 'two words' '' --flag")
                session, out = result.stdout.split("\n", 1)
                self.assertNotEqual(session, "outside")
                self.assertNotIn(session, ids)
                ids.add(session)
                self.assertEqual(out, "two words\0\0--flag\0" + "1\n")
                self.assertEqual(result.stderr.count("mode=local"), 1)
                self.assertNotIn(session, result.stderr)
        self.assertEqual(self.shell("go test").stdout, "outside\n")
        self.assertEqual(self.shell("AK_AUTO=0 claude").stdout, "outside\n\0outside\n")
        self.call("connect", env=dict(self.env, PATH=str(self.root / "launchers") + ":" + self.env["PATH"]))
        self.assertEqual((self.home / ".bashrc").read_text().count("# >>> AgentKernel launchers >>>"), 1)
        self.assertIn("1\n", self.shell("gemini").stdout)
        self.call("auto", "uninstall")
        for path in (".local", ".bashrc", ".claude", ".codex"):
            self.assertFalse((self.home / path).exists(), path)

    def test_add_and_remove_preserving_startup_files(self):
        rc = self.home / ".zshrc"
        rc.write_bytes(b"# keep without newline")
        self.call("connect", "--shell", "zsh", "codex")
        self.call("connect", "other-cli")
        self.assertEqual(set(self.status()["launchers"]), {"other-cli", "codex"})
        if shutil.which("zsh", path=self.env["PATH"]):
            self.assertIn("1\n", self.shell("other-cli", "zsh").stdout)
        with rc.open("a") as stream:
            stream.write("# later edit\n")
        self.call("disconnect", "codex")
        self.assertEqual(set(self.status()["launchers"]), {"other-cli"})
        self.assertFalse((self.root / "launchers/codex").exists())
        self.call("disconnect")
        self.assertEqual(self.status()["launchers"], {})
        self.assertEqual(rc.read_bytes(), b"# keep without newline\n# later edit\n")
        self.call("auto", "uninstall")
        self.assertFalse(self.root.exists())

    def test_gui_path_and_mixed_slot_ownership(self):
        self.call("auto", "install", "--no-hooks", "--slots", "1")
        self.call("connect", "--no-hooks", "gemini", "codex")
        self.assertFalse((self.home / ".bashrc").exists())
        agents = self.status()["launchers"]
        # Neither client is on the launcher host's PATH. The real targets
        # were located at connection time. Only go is available here.
        tools = self.home / "tools"
        tools.mkdir()
        (tools / "go").symlink_to(self.bin / "go")
        env = dict(self.env, PATH=f"{tools}:/usr/bin:/bin")
        with subprocess.Popen([agents["codex"], "a"], cwd=self.home, env=dict(env, HOLD="1"),
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as first:
            try:
                self.assertTrue(select.select([first.stdout], [], [], 5)[0])
                first_id = first.stdout.readline().strip()
                self.assertEqual(first.stdout.readline(), "a\0" + "1\n")
                with subprocess.Popen([agents["gemini"], "b"], cwd=self.home, env=env,
                                      stdout=subprocess.PIPE, text=True) as second:
                    try:
                        end = time.monotonic() + 4
                        while not self.status()["waiting"] and time.monotonic() < end:
                            time.sleep(.02)
                        self.assertEqual(self.status()["waiting"], 1)
                        self.call("disconnect", code=1)
                    finally:
                        first.communicate("release\n", timeout=5)
                    out = second.communicate(timeout=5)[0]
                    second_id, rest = out.split("\n", 1)
                    self.assertNotEqual(first_id, second_id)
                    self.assertEqual(rest, "b\0" + "1\n")
            finally:
                if first.poll() is None:
                    first.communicate("release\n", timeout=5)
        self.call("auto", "uninstall")
        self.assertFalse((self.home / ".local").exists())

    def test_persistent_settings_survive_connection(self):
        self.call("auto", "install", "--shell", "zsh", "--slots", "1")
        files = [self.home / p for p in (".zprofile", ".zshenv", ".claude/settings.json")]
        before = [p.read_bytes() for p in files]
        self.call("connect", "gemini", "claude")
        self.assertEqual(self.status()["slots"], 1)
        self.call("auto", "install", "--shell", "zsh")
        self.assertEqual(set(self.status()["launchers"]), {"gemini", "claude"})
        self.call("disconnect", "gemini")
        self.assertEqual([p.read_bytes() for p in files], before)
        self.call("auto", "uninstall")
        self.assertFalse((self.home / ".bashrc").exists())

    def test_untrusted_names_and_partial_updates(self):
        for name in ("not-installed", "../bin/go", "x;touch bad", "ak", "go", "sh"):
            self.call("connect", "codex", name, code=1)
            self.assertFalse(self.root.exists())
        rc = self.home / ".bashrc"
        self.call("connect", "codex")
        original = rc.read_bytes()
        path = self.root / "launchers/codex"
        path.write_text("# user replacement\n")
        self.call("auto", "uninstall", code=1)
        self.assertEqual(rc.read_bytes(), original)
        self.assertEqual(path.read_text(), "# user replacement\n")

    def test_scoped_login_path_and_existing_bash_env(self):
        self.call("connect", "--shell", "zsh", "codex")
        # Model a login shell placing system tools before the shims.
        command = 'PATH="$1"; export PATH; exec /bin/bash -c "go test"'
        args = ["agent", "--", "/bin/sh", "-c", command, "sh", self.env["PATH"]]
        self.assertEqual(self.call(*args), "1\n")
        marker = self.home / "user startup"
        marker.write_text("echo user-startup\n")
        output = self.call(*args, env=dict(self.env, BASH_ENV=str(marker)))
        self.assertEqual(output, "user-startup\noutside\n")
        self.call("auto", "uninstall")
        self.assertFalse((self.home / ".zprofile").exists())
        self.assertFalse((self.home / ".zshrc").exists())

    def test_zsh_native_and_launcher_rollback_are_compatible(self):
        zprofile = self.home / ".zprofile"
        zprofile.write_bytes(b"# existing profile")
        self.call("auto", "install", "--shell", "zsh")
        before = zprofile.read_bytes()
        self.call("connect", "--shell", "zsh", "gemini")
        self.assertEqual(zprofile.read_bytes(), before)
        self.call("auto", "uninstall")
        self.assertEqual(zprofile.read_bytes(), b"# existing profile")

    def test_connect_never_adopts_a_foreign_file_or_block(self):
        self.call("connect", "codex")
        rc = self.home / ".bashrc"
        block = rc.read_bytes()
        other = self.root / "launchers/git"
        other.write_text("# not a launcher\n")
        self.call("connect", "gemini", code=1)
        self.assertFalse((self.root / "launchers/gemini").exists())
        self.call("auto", "uninstall")
        self.assertEqual(other.read_text(), "# not a launcher\n")
        other.unlink()
        rc.write_bytes(block)
        self.call("connect", "codex", code=1)
        self.assertEqual(rc.read_bytes(), block)
        self.assertFalse((self.root / "agents.json").exists())

    def test_no_writable_launcher_ancestor(self):
        directory = self.home / ".local"
        directory.mkdir()
        directory.chmod(0o777)
        self.call("connect", "codex", code=1)
        self.assertFalse((self.home / ".bashrc").exists())
        self.assertEqual(directory.stat().st_mode & 0o777, 0o777)

    def test_recovery_and_one_off_launch(self):
        self.call("connect", "claude")
        self.assertIn("1\n", self.call("agent", "--", "other-cli"))
        (self.root / "enabled.json").unlink()
        self.call("auto", "uninstall")
        self.assertFalse((self.home / ".bashrc").exists())
        self.assertFalse(self.root.exists())
