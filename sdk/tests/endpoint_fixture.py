"""Stub only endpoint discovery. The unmodified execd container runs all commands."""

import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Discovery(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?")[0]
        if path not in {f"/v1/sandboxes/fixture/endpoints/{p}" for p in (44772, 18080)}:
            self.send_error(404)
            return
        data = json.dumps({
            "endpoint": "127.0.0.1:" + os.environ["EXECD_PORT"],
            "headers": {"X-EXECD-ACCESS-TOKEN": os.environ["EXECD_ACCESS_TOKEN"]},
        }).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


with ThreadingHTTPServer(("127.0.0.1", 0), Discovery) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = dict(os.environ, SANDBOX_ID="fixture", OPEN_SANDBOX_API_KEY="local-fixture",
               OPEN_SANDBOX_PROTOCOL="http", OPEN_SANDBOX_DOMAIN=f"127.0.0.1:{server.server_port}")
    env.pop("EXECD_ACCESS_TOKEN")
    try:
        subprocess.run(sys.argv[1:], env=env, check=True, timeout=60)
    finally:
        server.shutdown()
