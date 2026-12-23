#!/usr/bin/env python3
"""Exercise a staged Toolkit over its private MCP socket; never touch a service."""
import argparse
import json
import os
from pathlib import Path
import selectors
import shutil
import subprocess
import tempfile
import time


def smoke(bootstrap):
    node = shutil.which("node")
    if not node:
        raise RuntimeError("node not found")
    bootstrap = Path(bootstrap).resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="tk-preview-") as directory:
        home = Path(directory)
        socket = home / "m.sock"
        env = {"PATH": os.environ["PATH"], "HOME": directory,
               "XDG_CONFIG_HOME": str(home / "config"),
               "XDG_STATE_HOME": str(home / "state"),
               "XDG_RUNTIME_DIR": directory, "SHELL": "/bin/bash"}
        with (home / "stderr.log").open("wb") as log:
            process = subprocess.Popen(
                [node, str(bootstrap), "--mcp", "--socket", str(socket)],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log, env=env)
            selector = selectors.DefaultSelector()
            selector.register(process.stdout, selectors.EVENT_READ)
            buffer = b""

            def send(message):
                process.stdin.write((json.dumps(message) + "\n").encode())
                process.stdin.flush()

            def response(request_id):
                nonlocal buffer
                deadline = time.monotonic() + 8
                while time.monotonic() < deadline:
                    while b"\n" in buffer:
                        line, buffer = buffer.split(b"\n", 1)
                        message = json.loads(line)
                        if message.get("id") == request_id:
                            if "error" in message:
                                raise RuntimeError(str(message["error"]))
                            return message["result"]
                    if selector.select(max(0, deadline - time.monotonic())):
                        chunk = os.read(process.stdout.fileno(), 65536)
                        if not chunk:
                            raise RuntimeError("MCP process exited")
                        buffer += chunk
                raise TimeoutError("MCP response deadline")

            try:
                send({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                      "params": {"protocolVersion": "2025-11-25", "capabilities": {},
                                 "clientInfo": {"name": "preview-ops", "version": "1"}}})
                response(1)
                send({"jsonrpc": "2.0", "method": "notifications/initialized"})
                send({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
                tools = response(2)["tools"]
                if not socket.is_socket() or not any(t["name"] == "execute" for t in tools):
                    raise RuntimeError("private socket or execute tool unavailable")
                send({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                      "params": {"name": "execute", "arguments": {
                          "code": "printf preview-ops-ok", "timeout": 10}}})
                result = response(3)
                if result.get("isError") or "preview-ops-ok" not in json.dumps(result):
                    raise RuntimeError("execute smoke failed")
                return {"status": "PASS", "private_socket": True,
                        "initialize": True, "tools_list": len(tools), "execute": True}
            finally:
                selector.close()
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=4)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("bootstrap", help="staged package/bootstrap.cjs")
    args = parser.parse_args()
    print(json.dumps(smoke(args.bootstrap), sort_keys=True))
