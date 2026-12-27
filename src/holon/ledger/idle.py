"""What `holon mcp` does in a project without a ledger: answer politely and offer nothing.

Codex has one MCP list for all projects, so the server also starts where nobody asked for Holon.
This file uses the standard library only, which keeps that start fast and small.
"""
from __future__ import annotations

import json
import sys


def serve() -> None:
    for line in sys.stdin:
        try:
            m = json.loads(line)
        except ValueError:
            continue
        if not isinstance(m, dict) or m.get("id") is None or "method" not in m:
            continue
        r: dict = {"jsonrpc": "2.0", "id": m["id"]}
        if m["method"] == "initialize":
            r["result"] = {"protocolVersion": (m.get("params") or {}).get("protocolVersion") or "2025-06-18", "capabilities": {"tools": {}},
                           "serverInfo": {"name": "holon", "version": "idle"}}
        elif m["method"] == "tools/list":
            r["result"] = {"tools": []}
        elif m["method"] == "ping":
            r["result"] = {}
        else:
            r["error"] = {"code": -32601, "message": "Holon is not set up in this folder. Run `holon init` to start a ledger here."}
        print(json.dumps(r), flush=True)
