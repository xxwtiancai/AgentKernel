"""Exercise the installed agent shell integration in a disposable home."""

import fcntl
import json
import select
import subprocess
import tempfile
import time
import unittest
from contextlib import ExitStack
from pathlib import Path

AK = Path(__file__).resolve().parents[2] / "bin" / "ak"
TOOL = r"""#!/bin/sh
if [ "${0##*/}" = make ]; then exec go "$@"; fi
printf '%s\n' "${AK_AUTO_ACTIVE:-0}"
printf '%s\0' "$@"
if [ -n "${HOLD:-}" ]; then read -r gate; fi
if [ -n "${FAIL_LOG:-}" ]; then echo attempt >> "$FAIL_LOG"; exit 17; fi
"""


class AutoTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="ak auto ")
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        tools = self.home / "bin"
        tools.mkdir()
        for name in ("go", "make", "npm"):
            tool = tools / name
            tool.write_text(TOOL)
            tool.chmod(0o755)
        # No inherited shell startup files, session IDs, or agent settings.
        self.env = {"HOME": str(self.home), "PATH": f"{tools}:/usr/bin:/bin",
                    "CODEX_HOME": str(self.home / ".codex"),
                    "CLAUDE_CONFIG_DIR": str(self.home / "claude config")}
        self.root = self.home / ".local/share/agentkernel/auto"
        self.profile = self.home / ".zprofile"
        self.profile.write_text("# existing profile\n")
        self.settings = Path(self.env["CLAUDE_CONFIG_DIR"]) / "settings.json"
        self.settings.parent.mkdir()
        hook = {"hooks": [{"type": "command", "command": "true"}]}
        self.original = {"theme": "dark", "hooks": {"SessionStart": [hook]}}
        self.settings.write_text(json.dumps(self.original))
        self.auto("install", "--shell", "zsh", "--slots", "1")
        self.codex = self.activate(self.profile, CODEX_THREAD_ID="codex-test")
        hooks = json.loads(self.settings.read_text())["hooks"]["SessionStart"]
        self.assertEqual(len(hooks), 2)
        env_file = self.home / "session env"
        subprocess.run(["/bin/sh", "-c", hooks[1]["hooks"][0]["command"]], check=True,
                       env=dict(self.env, CLAUDE_ENV_FILE=str(env_file)), cwd=self.home, timeout=5)
        self.claude = self.activate(env_file, CLAUDE_CODE_SESSION_ID="claude-test")

    def auto(self, *args):
        return subprocess.check_output([AK, "auto", *args], env=self.env, cwd=self.home,
                                       text=True, timeout=5)

    def activate(self, profile, **values):
        env = dict(self.env, **values)
        env["PATH"] = subprocess.check_output(
            ["/bin/sh", "-c", '. "$1"; printf %s "$PATH"', "sh", profile],
            env=env, cwd=self.home, text=True, timeout=5)
        return env

    def test_preserve_arguments_and_exit_without_retry(self):
        args = ["test", "", "two words", "x\ny", "$(touch unexpected)", "*", "--", "-v"]
        log = self.home / "attempts"
        result = subprocess.run(["go", *args], check=False, env=dict(self.codex, FAIL_LOG=str(log)),
                                cwd=self.home, capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 17, result.stderr)
        self.assertEqual(result.stdout, "1\n" + "".join(a + "\0" for a in args))
        self.assertEqual(log.read_text(), "attempt\n")
        self.assertFalse((self.home / "unexpected").exists())

    def test_nested_and_unselected_calls(self):
        result = subprocess.run(["make", "test"], env=dict(self.claude, AK_AUTO_TRACE="1"),
                                cwd=self.home, capture_output=True, text=True, timeout=5, check=True)
        self.assertEqual(result.stdout, "1\ntest\0")
        self.assertEqual(result.stderr.count("mode=local"), 1)
        for env, args in [(self.codex, ["go", "env"]), (self.claude, ["npm", "install"]),
                          (dict(self.codex, AK_AUTO="0"), ["go", "test"]),
                          (dict(self.claude, AK_ACTIVE="1"), ["npm", "test"])]:
            self.assertEqual(subprocess.check_output(args, env=env, cwd=self.home, text=True,
                                                     timeout=5), "0\n" + args[1] + "\0")
        self.assertEqual(self.activate(self.profile)["PATH"], self.env["PATH"])

    def test_restricted_clients_stay_local(self):
        for env in (dict(self.codex, CODEX_SANDBOX="seatbelt"), dict(self.claude, SANDBOX_RUNTIME="1")):
            self.assertEqual(subprocess.check_output(["go", "test"], env=env, cwd=self.home,
                                                     text=True, timeout=5), "1\ntest\0")
            refused = subprocess.run(["go", "test"], env=dict(env, AK_AUTO="pool", AK_TRUST_POOL="1"),
                                     cwd=self.home, capture_output=True, text=True, timeout=5, check=False)
            self.assertNotEqual(refused.returncode, 0)
            self.assertIn("AK_TRUST_POOL", refused.stderr)
            self.assertEqual(refused.stdout, "")

    def test_agents_contend_for_the_same_slot(self):
        def start(env, *args):
            return subprocess.Popen(args, cwd=self.home, env=env, text=True,
                                    stdin=subprocess.PIPE, stdout=subprocess.PIPE)

        with start(dict(self.codex, HOLD="1"), "go", "build") as first:
            self.assertTrue(select.select([first.stdout], [], [], 5)[0])
            self.assertEqual(first.stdout.readline(), "1\n")
            self.assertIn("Local slots: 1/1 busy", self.auto("status"))
            with start(self.claude, "npm", "test") as second:
                try:
                    self.assertFalse(select.select([second.stdout], [], [], 0.3)[0])
                finally:
                    first.communicate("release\n", timeout=5)
                self.assertEqual(second.communicate(timeout=5)[0], "1\ntest\0")
                self.assertEqual(second.returncode, 0)
            self.assertEqual(first.returncode, 0)
        self.assertIn("Local slots: 0/1 busy", self.auto("status"))

    def wait_for_leader(self, proc):
        # Wait for actual admission ownership, not a guess based on startup time.
        with (self.root / "enabled.json").open("rb") as gate:
            deadline = time.monotonic() + 4
            while time.monotonic() < deadline:
                self.assertIsNone(proc.poll())
                try:
                    fcntl.flock(gate, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    return
                fcntl.flock(gate, fcntl.LOCK_UN)
                time.sleep(0.01)
        self.fail("no waiting command owns the next local admission")

    def test_waiter_has_first_use_of_any_released_slot(self):
        self.auto("install", "--shell", "zsh", "--slots", "2")
        with ExitStack() as stack:
            occupied = [stack.enter_context((self.root / f"slot-{i}").open("rb")) for i in range(2)]
            for slot in occupied:
                fcntl.flock(slot, fcntl.LOCK_EX)
            first = stack.enter_context(subprocess.Popen(
                ["go", "test"], cwd=self.home, env=dict(self.codex, HOLD="1"),
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True))
            try:
                self.wait_for_leader(first)
                self.assertIn("2/2 busy", self.auto("status"))
                later = stack.enter_context(subprocess.Popen(
                    ["npm", "test"], cwd=self.home, env=self.claude,
                    stdout=subprocess.PIPE, text=True))
                occupied[1].close()
                ready = select.select([first.stdout, later.stdout], [], [], 5)[0]
                self.assertEqual(ready, [first.stdout])
                self.assertEqual(first.stdout.readline(), "1\n")
                self.assertIn("2/2 busy", self.auto("status"))
                # The first child is still running. Releasing slot 0 must
                # admit another command without waiting for that child.
                occupied[0].close()
                self.assertEqual(later.communicate(timeout=5)[0], "1\ntest\0")
                self.assertEqual(later.returncode, 0)
            finally:
                for slot in occupied:
                    slot.close()
                first.communicate("release\n", timeout=5)
        self.assertIn("0/2 busy", self.auto("status"))

    def test_terminated_waiter_leaves_no_reservation(self):
        with (self.root / "slot-0").open("rb") as slot:
            fcntl.flock(slot, fcntl.LOCK_EX)
            with subprocess.Popen(["go", "test"], cwd=self.home, env=self.codex,
                                  stdout=subprocess.PIPE) as first:
                try:
                    self.wait_for_leader(first)
                finally:
                    first.terminate()
                    self.assertEqual(first.communicate(timeout=5)[0], b"")
                self.assertNotEqual(first.returncode, 0)
            with (self.root / "enabled.json").open("rb") as gate:
                fcntl.flock(gate, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = subprocess.check_output(["npm", "test"], cwd=self.home, env=self.claude, timeout=5)
        self.assertEqual(result, b"1\ntest\0")
        self.auto("uninstall")
        self.assertFalse(self.root.exists())

    def test_uninstall_preserves_other_settings(self):
        with self.profile.open("a") as stream:
            stream.write("# later edit\n")
        self.auto("uninstall")
        self.assertEqual(self.profile.read_text(), "# existing profile\n# later edit\n")
        self.assertEqual(json.loads(self.settings.read_text()), self.original)
        self.assertIn("not installed", self.auto("status"))
        self.assertFalse(self.root.exists())
        self.assertFalse((self.home / ".zshenv").exists())
        self.auto("uninstall")
        fresh = self.activate(self.profile, CODEX_THREAD_ID="codex-test")
        self.assertEqual(fresh["PATH"], self.env["PATH"])
        for env in (fresh, self.codex):
            self.assertEqual(subprocess.check_output(["go", "test"], env=env,
                                                     cwd=self.home, text=True, timeout=5), "0\ntest\0")

    def test_busy_uninstall_does_not_disrupt_a_build(self):
        before = self.settings.read_bytes()
        with subprocess.Popen(["make", "test"], cwd=self.home, env=dict(self.claude, HOLD="1"),
                              text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as build:
            try:
                self.assertTrue(select.select([build.stdout], [], [], 5)[0])
                self.assertEqual(build.stdout.readline(), "1\n")
                result = subprocess.run([AK, "auto", "uninstall"], env=self.env, cwd=self.home,
                                        capture_output=True, text=True, timeout=5, check=False)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("busy", result.stderr)
                self.assertEqual(self.settings.read_bytes(), before)
                self.assertIn("1/1 busy", self.auto("status"))
            finally:
                build.communicate("release\n", timeout=5)
            self.assertEqual(build.returncode, 0)
        self.auto("uninstall")
        self.assertFalse(self.root.exists())

    def test_clean_home_round_trip_including_reinstall(self):
        for shell in ("bash", "zsh"):
            with self.subTest(shell=shell), tempfile.TemporaryDirectory() as directory:
                home = Path(directory)
                env = {"HOME": directory, "PATH": self.env["PATH"]}
                for limit in ("4", "1"):
                    subprocess.run([AK, "auto", "install", "--shell", shell, "--slots", limit],
                                   cwd=home, env=env, capture_output=True, check=True, timeout=10)
                for _ in range(2):
                    subprocess.run([AK, "auto", "uninstall"], cwd=home, env=env,
                                   capture_output=True, check=True, timeout=10)
                self.assertEqual(list(home.iterdir()), [])

    def test_uninstall_retains_later_settings_and_foreign_files(self):
        current = json.loads(self.settings.read_text())
        current["hooks"]["SessionStart"].append({"hooks": [{"type": "command", "command": "echo new"}]})
        current["permissions"] = {"deny": ["Bash(example)"]}
        current["sandbox"] = {"enabled": True}
        self.settings.write_text(json.dumps(current, indent=2))
        current["hooks"]["SessionStart"].pop(1)
        spare = self.root / "shims" / "user-file"
        spare.write_text("keep")
        self.auto("uninstall")
        self.assertEqual(json.loads(self.settings.read_text()), current)
        self.assertEqual(spare.read_text(), "keep")
        self.assertEqual(set(self.root.rglob("*")), {spare.parent, spare})
        self.auto("uninstall")
        self.assertEqual(spare.read_text(), "keep")

    def test_refuse_ambiguous_cleanup_before_any_edits(self):
        for target in (self.root / "ak", self.root / "shims" / "go", self.root / "slot-0",
                       self.profile, self.settings):
            with self.subTest(target=target.name):
                saved = target.with_name(target.name + ".original")
                target.rename(saved)
                target.symlink_to(saved)
                try:
                    result = subprocess.run([AK, "auto", "uninstall"], env=self.env,
                                            cwd=self.home, capture_output=True, check=False, timeout=5)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertTrue(target.is_symlink())
                    self.assertIn("AgentKernel auto", (self.home / ".zshenv").read_text())
                    self.assertTrue((self.root / "enabled.json").exists())
                    self.assertIn("agentkernel/auto/shims", self.settings.read_text())
                finally:
                    target.unlink()
                    saved.rename(target)
        shim = self.root / "shims" / "go"
        original = shim.read_bytes()
        shim.write_text("# replaced by user\n")
        with self.assertRaises(subprocess.CalledProcessError):
            self.auto("uninstall")
        self.assertEqual(shim.read_text(), "# replaced by user\n")
        shim.write_bytes(original)
        self.auto("uninstall")
        self.assertFalse(self.root.exists())

    def test_previous_installation_without_receipt(self):
        manifest = self.root / "enabled.json"
        legacy = json.loads(manifest.read_text())
        del legacy["receipt"]
        manifest.write_text(json.dumps(legacy))
        self.auto("uninstall")
        self.assertFalse(self.root.exists())
        self.assertEqual(self.profile.read_text(), "# existing profile\n")
        self.assertEqual(json.loads(self.settings.read_text()), self.original)

    def test_previous_uninstaller_left_private_files(self):
        # Reproduce the old layout after its uninstall removed the manifest
        # and startup edits, but left the copied client and all shims in place.
        (self.root / "enabled.json").unlink()
        self.profile.write_text("# current user settings\n")
        (self.home / ".zshenv").write_text("")
        self.settings.write_text(json.dumps(self.original))
        self.auto("uninstall")
        self.assertFalse(self.root.exists())
        self.assertEqual(self.profile.read_text(), "# current user settings\n")
        self.assertEqual((self.home / ".zshenv").read_text(), "")
        self.assertEqual(self.settings.read_text(), json.dumps(self.original))

    def test_missing_manifest_recovers_only_exact_markers(self):
        (self.root / "enabled.json").unlink()
        self.auto("uninstall")
        self.assertFalse(self.root.exists())
        self.assertEqual(self.profile.read_text(), "# existing profile\n")
        self.assertEqual(json.loads(self.settings.read_text()), self.original)

    def test_upgrade_from_static_slots_and_detect_missing_receipts(self):
        manifest = self.root / "enabled.json"
        config = json.loads(manifest.read_text())
        del config["receipt"]["adaptive"]
        for name in ("sessions", "session-gate"):
            del config["receipt"]["files"][name]
            (self.root / name).unlink()
        manifest.write_text(json.dumps(config))
        self.assertIn("Legacy fixed installation", self.auto("status"))
        self.auto("install", "--shell", "zsh")
        self.assertIn("0/1 busy", self.auto("status"))
        self.auto("install", "--shell", "zsh", "--slots", "2")
        self.assertIn("0/2 busy", self.auto("status"))
        self.wait_for_queue(0)
        original = manifest.read_bytes()
        partial = json.loads(original)
        del partial["receipt"]["files"]["sessions"]
        manifest.write_text(json.dumps(partial))
        with self.assertRaises(subprocess.CalledProcessError):
            self.auto("uninstall")
        self.assertTrue((self.root / "sessions").is_file())
        manifest.write_bytes(original)
        self.auto("uninstall")
        self.assertFalse(self.root.exists())
        self.assertEqual(self.profile.read_text(), "# existing profile\n")
        self.assertEqual(json.loads(self.settings.read_text()), self.original)

    def test_truncated_receipt_aborts_before_any_write(self):
        manifest = self.root / "enabled.json"
        broken = json.loads(manifest.read_text())
        broken["receipt"]["files"] = {}
        manifest.write_text(json.dumps(broken))
        before = {p: p.read_bytes() for p in (self.profile, self.settings, manifest, self.root / "ak")}
        result = subprocess.run([AK, "auto", "uninstall"], env=self.env, cwd=self.home,
                                capture_output=True, text=True, timeout=5, check=False)
        self.assertNotEqual(result.returncode, 0)
        for path, content in before.items():
            self.assertEqual(path.read_bytes(), content)

    def wait_for_queue(self, count):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if f"Adaptive queue: {count} waiting" in self.auto("status"):
                return
            time.sleep(.01)
        self.fail(f"missing {count} registered waiters")

    def test_another_session_precedes_the_running_sessions_backlog(self):
        pipes = dict(cwd=self.home, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        with ExitStack() as stack:
            def launch(env):
                child = stack.enter_context(subprocess.Popen(
                    ["go", "test"], env=dict(env, HOLD="1"), **pipes))
                stack.callback(stop, child)
                return child

            def stop(child):
                if child.poll() is None:
                    child.terminate()
                    child.wait(timeout=5)

            first = launch(self.codex)
            self.assertTrue(select.select([first.stdout], [], [], 5)[0])
            self.assertEqual(first.stdout.readline(), "1\n")
            siblings = [launch(self.codex) for _ in range(3)]
            self.wait_for_leader(siblings[0])
            self.wait_for_queue(3)
            # Even equal raw IDs must be distinct across agent families.
            newcomers = [launch(dict(self.claude, CLAUDE_CODE_SESSION_ID="codex-test"))
                         for _ in range(4)]
            self.wait_for_queue(7)
            first.communicate("release\n", timeout=5)
            self.assertEqual(first.returncode, 0)
            served = [1, 0]
            pending = {p.stdout: p for p in siblings + newcomers}
            while pending:
                ready = select.select(list(pending), [], [], 5)[0]
                self.assertEqual(len(ready), 1)
                proc = pending.pop(ready[0])
                served[int(proc in newcomers)] += 1
                self.assertLessEqual(abs(served[0] - served[1]), 1, served)
                self.assertEqual(proc.communicate("release\n", timeout=5)[0], "1\ntest\0")
                self.assertEqual(proc.returncode, 0)
            self.wait_for_queue(0)

    def test_fixed_override_and_worker_precedence(self):
        for extra, expected in (({}, "GOMAXPROCS="), ({"GOMAXPROCS": "7"}, ""),
                                ({"AK_AUTO": "fixed"}, "policy=fixed")):
            result = subprocess.run(["go", "build"], check=True, cwd=self.home, timeout=5,
                                    env=dict(self.codex, AK_AUTO_TRACE="1", **extra),
                                    text=True, capture_output=True)
            self.assertEqual(result.stdout, "1\nbuild\0")
            self.assertIn(expected, result.stderr)
            if extra:
                self.assertNotIn("GOMAXPROCS=", result.stderr)
