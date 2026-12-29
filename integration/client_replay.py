"""Run installed agent CLIs with local model fixtures and a real one-slot queue."""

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

AK = str(Path(__file__).resolve().parents[1] / "bin" / "ak")
PROMPT = "Run make check exactly once in the current directory."
RECIPE = r"""check:
	@printf 'routed=%s\n' "$$AK_AUTO_ACTIVE" >> actual.txt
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
    return ["gemini", "-e", "none", "--approval-mode", "default", "--policy", str(policy),
            "--fake-responses", str(fake), "-p", PROMPT]


def run(client, binaries, base, home):
    work = home / "fixture"
    work.mkdir()
    (work / "Makefile").write_text(RECIPE)
    receipt = work / "actual.txt"
    env = dict(HOME=str(home), PATH=os.pathsep.join([binaries, str(Path(shutil.which("node")).parent),
                                                  os.defpath]), SHELL="/bin/bash", CI="true",
               TERM="dumb", NO_COLOR="1")

    def ak(*args):
        return subprocess.check_output([AK, *args], env=env, cwd=work, timeout=15, text=True)

    ak("auto", "install", "--no-hooks", "--slots", "1")
    ak("connect", "--no-hooks", client)
    launch = json.loads(ak("auto", "status", "--json"))["launchers"][client]
    command = invocation(client, base, env, home)
    command[0] = launch
    print("client", client, subprocess.check_output([launch, "--version"], env=env, cwd=work,
                                                    timeout=30, text=True).strip(), flush=True)
    with subprocess.Popen([AK, "exec", "--", "/bin/sh", "-c", "echo ready; read -r release"],
                          cwd=work, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as holder:
        try:
            if not select.select([holder.stdout], [], [], 8)[0] or holder.stdout.readline() != b"ready\n":
                raise RuntimeError("the first task did not hold a slot")
            with subprocess.Popen(command, cwd=work, env=env, stdin=subprocess.DEVNULL) as proc:
                try:
                    deadline = time.monotonic() + 60
                    while proc.poll() is None and time.monotonic() < deadline:
                        if receipt.exists():
                            raise RuntimeError("the client ran make while the slot was busy")
                        status = json.loads(ak("auto", "status", "--json"))
                        if status["waiting"] == 1 and status["busy"] == 1:
                            break
                        time.sleep(.08)
                    else:
                        raise RuntimeError(f"no queued tool call, client exit={proc.poll()}")
                    holder.communicate(b"release\n", timeout=5)
                    if proc.wait(timeout=45) or receipt.read_text() != "routed=1\n":
                        raise RuntimeError("expected one routed Make invocation")
                finally:
                    if proc.poll() is None:
                        proc.kill()
        finally:
            if holder.poll() is None:
                holder.communicate(b"release\n", timeout=5)
    ak("auto", "uninstall")
    if (home / ".local/share/agentkernel/auto").exists():
        raise RuntimeError("queue left behind")
    print(f"PASS {client} waited for capacity, ran make once and uninstalled")


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), Model) as server, tempfile.TemporaryDirectory() as tmp:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            run(sys.argv[1], sys.argv[2], f"http://127.0.0.1:{server.server_port}", Path(tmp))
        finally:
            server.shutdown()
