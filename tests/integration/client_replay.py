"""Run installed agent CLIs with local model fixtures and a real one-slot queue."""

from contextlib import ExitStack
import json
import os
import select
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

AK = str(Path(__file__).resolve().parents[2] / "bin" / "ak")
PROMPT = "Run make check exactly once in the current directory."
RECIPE = r"""check:
	@printf '%s:%s\n' "$$AK_AUTO_ACTIVE" "$$AK_AGENT_SESSION" >> actual.txt
"""


def codex_events(request):
    tools = {t.get("name") for t in request.get("tools", [])}
    tool = next((t for t in ("shell_command", "exec_command", "shell") if t in tools), None)
    if not tool:
        raise ValueError("missing shell tool")
    if "function_call_output" in json.dumps(request["input"]):
        item = dict(type="message", id="msg_end", role="assistant", status="completed",
                    content=[dict(type="output_text", text="done", annotations=[])])
    else:
        args = {"command": ["make", "check"]} if tool == "shell" else (
            {"cmd": "make check"} if tool == "exec_command" else {"command": "make check"})
        item = dict(type="function_call", id="fc_check", call_id="call_check", name=tool,
                    arguments=json.dumps(args), status="completed")
    response = dict(id="resp_" + item["id"], object="response", model=request["model"])
    yield dict(type="response.created", response=dict(response, status="in_progress", output=[]))
    yield dict(type="response.output_item.done", output_index=0, item=item)
    yield dict(type="response.completed", response=dict(response, status="completed", output=[item]))


def claude_events(request):
    use = (any(t.get("name") == "Bash" for t in request.get("tools", []))
           and "tool_result" not in json.dumps(request["messages"]))
    message = dict(id="msg_local", type="message", role="assistant", model=request["model"],
                   content=[], stop_reason=None, stop_sequence=None, usage=dict(input_tokens=12, output_tokens=1))
    yield dict(type="message_start", message=message)
    if use:
        block = dict(type="tool_use", id="toolu_check", name="Bash", input={})
        delta = dict(type="input_json_delta", partial_json=json.dumps({"command": "make check"}))
    else:
        block, delta = dict(type="text", text=""), dict(type="text_delta", text="done")
    yield dict(type="content_block_start", index=0, content_block=block)
    yield dict(type="content_block_delta", index=0, delta=delta)
    yield dict(type="content_block_stop", index=0)
    yield dict(type="message_delta", delta=dict(stop_reason="tool_use" if use else "end_turn",
                                              stop_sequence=None), usage=dict(output_tokens=10))
    yield dict(type="message_stop")


class Model(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        request = json.loads(body)
        if self.path.endswith("/responses"):
            events = codex_events(request)
        elif "/messages" in self.path:
            events = claude_events(request)
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for event in events:
            self.wfile.write(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n".encode())


def invocation(client, base, env, home):
    if client == "codex":
        (home / ".codex").mkdir(exist_ok=True)
        env["CODEX_HOME"] = str(home / ".codex")
        return ["codex", "exec", "--skip-git-repo-check", "--sandbox", "workspace-write",
                "-c", 'model_provider="fixture"', "-c", 'model_providers.fixture.name="Fixture"',
                "-c", f'model_providers.fixture.base_url="{base}/v1"',
                "-c", 'model_providers.fixture.wire_api="responses"', "-m", "gpt-5.4", PROMPT]
    if client == "claude":
        env.update(ANTHROPIC_BASE_URL=base, ANTHROPIC_API_KEY="ci-placeholder",
                   CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1", DISABLE_AUTOUPDATER="1")
        return ["claude", "-p", PROMPT, "--no-session-persistence", "--tools", "Bash",
                "--allowedTools", "Bash(make check)", "--model", "claude-sonnet-4-6"]
    if client != "gemini":
        raise ValueError("unexpected test client")
    env.update(GEMINI_API_KEY="ci-placeholder", GEMINI_CLI_HOME=str(home), GEMINI_TELEMETRY_ENABLED="false",
               GEMINI_PTY_INFO="child_process")
    settings = home / ".gemini/settings.json"
    settings.parent.mkdir(exist_ok=True)
    settings.write_text(json.dumps({"general": {"enableAutoUpdate": False, "enableAutoUpdateNotification": False},
                                    "privacy": {"usageStatisticsEnabled": False}, "telemetry": {"enabled": False}}))
    policy = home / "policy.toml"
    policy.write_text("""[[rule]]
toolName = "run_shell_command"
commandRegex = 'make check"'
decision = "allow"
priority = 100
[[rule]]
toolName = "run_shell_command"
decision = "deny"
priority = 90
""")
    fake = home / "replay.jsonl"
    with fake.open("w") as stream:
        for part in [{"functionCall": {"name": "run_shell_command", "args": {"command": "make check"}}},
                     {"text": "done"}]:
            candidate = {"content": {"parts": [part], "role": "model"}, "finishReason": "STOP", "index": 0}
            print(json.dumps({"method": "generateContentStream", "response": [{"candidates": [candidate]}]}),
                  file=stream)
    # Trust only this newly created, disposable fixture for this invocation.
    return ["gemini", "--skip-trust", "-e", "none", "--model", "gemini-2.5-flash",
            "--approval-mode", "default", "--policy", str(policy),
            "--fake-responses", str(fake), "-p", PROMPT]


def stop(proc):
    if proc.poll() is None:
        proc.kill()


def run(client, binaries, base, home, mode):
    clients = ("claude", client)
    env = dict(HOME=str(home), PATH=os.pathsep.join([binaries, str(Path(shutil.which("node")).parent),
                                                    os.defpath]), SHELL="/bin/bash", CI="true",
               TERM="dumb", NO_COLOR="1")

    def ak(*args):
        return subprocess.check_output([AK, *args], env=env, cwd=home, timeout=15, text=True)

    ak("auto", "install", "--no-hooks", "--slots", "1")
    terminal = mode in ("bash", "zsh")
    if terminal:
        env["SHELL"] = "/bin/" + mode
    ak("connect", *(["--shell", mode] if terminal else ["--no-hooks"]), *clients)
    launchers = json.loads(ak("auto", "status", "--json"))["launchers"]
    calls = []
    for name in clients:
        work = home / (name + "-fixture")
        work.mkdir()
        (work / "Makefile").write_text(RECIPE)
        isolated = env.copy()
        command = invocation(name, base, isolated, home)
        print("client", name, subprocess.check_output([launchers[name], "--version"], env=isolated,
                                                      cwd=work, timeout=30, text=True).strip(), flush=True)
        if terminal:
            rc = str(home / f".{mode}rc")
            command = [env["SHELL"], "-c", '. "$1"; shift; exec "$@"', "shell", rc, *command]
        else:
            command[0] = launchers[name]
        calls.append((command, isolated, work))

    with ExitStack() as stack:
        def spawn(cmd, **options):
            proc = stack.enter_context(subprocess.Popen(cmd, **options))
            stack.callback(stop, proc)
            return proc

        holder = spawn([AK, "exec", "--", "/bin/sh", "-c", "echo ready; read -r release"],
                       cwd=home, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        if not select.select([holder.stdout], [], [], 8)[0] or holder.stdout.readline() != b"ready\n":
            raise RuntimeError("the first task did not hold a slot")
        running = {work: spawn(cmd, cwd=work, env=variables, stdin=subprocess.DEVNULL)
                   for cmd, variables, work in calls}
        deadline = time.monotonic() + 70
        while time.monotonic() < deadline:
            for work, proc in running.items():
                if (work / "actual.txt").exists():
                    raise RuntimeError(f"{work.name} bypassed the occupied slot")
                if proc.poll() is not None:
                    raise RuntimeError(f"{work.name} exited before admission with {proc.returncode}")
            state = json.loads(ak("auto", "status", "--json"))
            if state["waiting"] == len(clients) and state["busy"] == 1:
                break
            time.sleep(.1)
        else:
            raise RuntimeError("two tool calls did not reach the same queue")
        print("observed both clients waiting behind one occupied slot", flush=True)
        holder.communicate(b"release\n", timeout=5)
        keys = set()
        for work, proc in running.items():
            if proc.wait(timeout=55):
                raise RuntimeError(f"{work.name} failed with {proc.returncode}")
            lines = (work / "actual.txt").read_text().splitlines()
            if len(lines) != 1 or not lines[0].startswith("1:") or not lines[0][2:]:
                raise RuntimeError("expected one routed Make invocation with a session")
            keys.add(lines[0][2:])
        if len(keys) != len(clients):
            raise RuntimeError("independent launches shared one session")
    ak("auto", "uninstall")
    if any((home / p).exists() for p in (".local/share/agentkernel/auto", ".bashrc", ".zshrc", ".zprofile")):
        raise RuntimeError("queue or shell activation left behind")
    print(f"PASS {clients}: two unique sessions, one make each, clean uninstall")


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), Model) as server, tempfile.TemporaryDirectory() as tmp:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            run(sys.argv[1], sys.argv[2], f"http://127.0.0.1:{server.server_port}", Path(tmp), sys.argv[3])
        finally:
            server.shutdown()
