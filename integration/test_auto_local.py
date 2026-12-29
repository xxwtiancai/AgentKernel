"""Drive the public local queue through real, isolated executables."""

import json
import os
import select
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

AK = str(Path(__file__).resolve().parents[1] / "bin" / "ak")


class LocalQueueTests(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory(prefix="ak launcher ")
        self.addCleanup(home.cleanup)
        self.home = Path(home.name)
        self.env = {"HOME": home.name, "PATH": f"{home.name}:/usr/bin:/bin",
                    "SHELL": "/bin/false", "AK_AUTO_TRACE": "1"}
        tool = self.home / "go"
        tool.write_text("#!/bin/sh\nprintf '%s\\n' \"${AK_AUTO_ACTIVE:-0}\"\n")
        tool.chmod(0o700)

    def call(self, *args, code=0, env=None):
        result = subprocess.run([AK, *args], cwd=self.home, env=env or self.env, timeout=8,
                                text=True, capture_output=True, check=False)
        self.assertEqual(result.returncode, code, result.stderr)
        return result

    def install(self):
        self.call("auto", "install", "--no-hooks", "--slots", "1")

    def status(self):
        return json.loads(self.call("auto", "status", "--json").stdout)

    def test_private_install_never_touches_settings(self):
        self.assertFalse(self.status()["installed"])
        for name in (".claude/settings.json", ".codex/config.toml", ".zprofile"):
            path = self.home / name
            path.parent.mkdir(exist_ok=True)
            path.write_text("unrelated settings\n")
        before = {p: p.read_bytes() for p in self.home.rglob("*") if p.is_file()}
        self.install()
        self.call("auto", "install", "--no-hooks")
        self.assertTrue(self.status()["installed"])
        self.assertEqual(self.status()["slots"], 1)
        self.call("auto", "install", "--shell", "zsh", "--no-hooks", code=2)
        self.call("auto", "uninstall")
        self.assertFalse((self.home / ".local").exists())
        self.assertEqual(before, {p: p.read_bytes() for p in self.home.rglob("*") if p.is_file()})

    def test_missing_manifest_does_not_guess_private_installation_is_zsh(self):
        self.install()
        (self.home / ".local/share/agentkernel/auto/enabled.json").unlink()
        settings = self.home / ".claude/settings.json"
        settings.parent.mkdir()
        settings.write_text("invalid and unrelated")
        self.call("auto", "uninstall")
        self.assertEqual(settings.read_text(), "invalid and unrelated")
        self.assertFalse((self.home / ".local/share/agentkernel/auto").exists())

    def test_old_agent_path_does_not_reactivate_after_private_install(self):
        self.call("auto", "install", "--shell", "zsh")
        shims = self.home / ".local/share/agentkernel/auto/shims"
        stale = dict(self.env, CODEX_THREAD_ID="old", PATH=f"{shims}:{self.env['PATH']}")
        self.call("auto", "uninstall")
        self.install()
        self.assertEqual(subprocess.check_output(["go", "test"], env=stale), b"0\n")
        scoped = self.call("agent", "--session", "fresh", "--", "sh", "-c",
                           'test "$AK_SESSION" = fresh && go test', env=dict(stale, AK_SESSION="outer"))
        self.assertEqual(scoped.stdout, "1\n")

    def test_launch_scopes_only_its_own_children(self):
        self.install()
        result = self.call("agent", "--session", "private-key", "--", "sh", "-c",
                           "go env; go test; go build")
        self.assertEqual(result.stdout, "0\n1\n1\n")
        self.assertEqual(result.stderr.count("agent=custom tool=go mode=local"), 2)
        self.assertNotIn("private-key", result.stderr)
        self.assertEqual(subprocess.check_output(["go", "test"], env=self.env), b"0\n")
        self.assertEqual(self.status()["busy"], 0)

    def test_explicit_tasks_and_agent_tools_share_one_limit(self):
        self.install()
        pipes = dict(env=self.env, cwd=self.home, text=True, stdout=subprocess.PIPE,
                     stderr=subprocess.PIPE, stdin=subprocess.PIPE)
        with subprocess.Popen([AK, "exec", "--session", "batch", "--", "sh", "-c",
                               "echo ready; read -r done"], **pipes) as holder:
            try:
                self.assertTrue(select.select([holder.stdout], [], [], 5)[0])
                self.assertEqual(holder.stdout.readline(), "ready\n")
                self.assertEqual(self.status()["busy"], 1)
                with subprocess.Popen([AK, "agent", "--session", "review", "--", "sh", "-c",
                                       "go test"], **pipes) as other:
                    try:
                        for _ in range(100):
                            if self.status()["waiting"] == 1:
                                break
                            if select.select([other.stdout], [], [], .02)[0]:
                                self.fail("agent bypassed the occupied slot")
                        self.assertEqual(self.status()["waiting"], 1)
                        self.call("auto", "uninstall", code=1)
                    finally:
                        holder.communicate("release\n", timeout=5)
                    self.assertEqual(other.communicate(timeout=5)[0], "1\n")
                    self.assertEqual(other.returncode, 0)
            finally:
                if holder.poll() is None:
                    holder.communicate("release\n", timeout=5)
        self.call("auto", "uninstall")

    def test_exec_preserves_argv_failure_and_nested_calls(self):
        self.install()
        result = self.call("exec", "--", AK, "exec", "--", "sh", "-c",
                           'printf "%s\\n" "$@"; exit 17', "_", "", "--", "a b", "$(touch bad)", code=17)
        self.assertEqual(result.stdout, "\n--\na b\n$(touch bad)\n")
        self.assertFalse((self.home / "bad").exists())
        self.assertEqual(result.stderr.count("mode=local"), 1)
        self.call("exec", "--", "missing-tool-38511", code=127)
        self.assertEqual(self.status()["busy"], 0)

    def test_background_only_changes_the_scheduled_child(self):
        self.install()
        parent = os.getpriority(os.PRIO_PROCESS, 0)
        for arguments in (["exec", "--background", "--"], ["exec", "--"]):
            with subprocess.Popen([AK, *arguments, "/bin/sh", "-c", "echo $$; read -r release"],
                                  cwd=self.home, env=self.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, text=True) as proc:
                try:
                    self.assertTrue(select.select([proc.stdout], [], [], 5)[0])
                    pid = int(proc.stdout.readline())
                    if "--background" in arguments:
                        end = time.monotonic() + 3
                        while os.getpriority(os.PRIO_PROCESS, pid) < 8 and time.monotonic() < end:
                            time.sleep(.01)
                        self.assertEqual(os.getpriority(os.PRIO_PROCESS, pid), max(parent, 8))
                    else:
                        self.assertEqual(os.getpriority(os.PRIO_PROCESS, pid), parent)
                    self.assertEqual(os.getpriority(os.PRIO_PROCESS, proc.pid), parent)
                finally:
                    _, trace = proc.communicate("release\n", timeout=5)
                if "--background" in arguments:
                    self.assertIn("ak priority: background=true", trace)

    def test_refuse_unconfigured_or_ambiguous_commands(self):
        self.call("exec", "--", "touch", "bad", code=1)
        self.call("agent", "--session", "job", "--", "touch", "bad", code=1)
        self.install()
        self.call("exec", "touch", "bad", code=2)
        self.call("exec", "--session", "--", "touch", "bad", code=2)
        self.call("agent", "--session=", "--", "touch", "bad", code=2)
        self.call("agent", "--session", "scope", "--", "touch", "bad", code=1,
                  env=dict(self.env, AK_AUTO="pool", AK_TRUST_POOL="1"))
        self.assertFalse((self.home / "bad").exists())

    def test_empty_path_has_explicit_commands_only(self):
        env = dict(self.env, PATH="/nonexistent")
        self.call("auto", "install", "--no-hooks", env=env)
        self.assertEqual(self.status()["tools"], [])
        self.call("exec", "--", "/bin/echo", "ready", env=env)
        self.call("auto", "uninstall", env=env)
