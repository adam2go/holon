#!/usr/bin/env python3
"""Fake agents for the tests. Speaks all three vendors' protocols depending on the arguments, without network or quota."""
import json
import os
import sys

OLD = os.environ.get("FAKE_OLD")


def out(o):
    sys.stdout.write(json.dumps(o, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def rows():
    while True:
        line = sys.stdin.readline()
        if not line:
            return
        yield json.loads(line)


def claude():
    it, sid = rows(), "c-1"
    said = []

    def text(t):
        out({"type": "stream_event", "event": {"type": "message_start", "message": {"id": "m"}}})
        out({"type": "stream_event", "event": {"type": "content_block_start", "index": 0, "content_block": {"type": "thinking"}}})
        out({"type": "stream_event", "event": {"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "let me think"}}})
        for x in (t[:2], t[2:]):
            out({"type": "stream_event", "event": {"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": x}}})
        out({"type": "assistant", "message": {"id": "m", "content": [{"type": "text", "text": t}]}})

    for d in it:
        if d["type"] == "control_request":
            r = d["request"]
            if r["subtype"] == "initialize":
                if OLD:
                    out({"type": "control_response", "response": {"subtype": "error", "request_id": d["request_id"], "error": "unknown"}})
                    continue
                out({"type": "control_response", "response": {"subtype": "success", "request_id": d["request_id"], "response": {"models": [{"value": "default"}, {"value": "opus", "displayName": "Opus", "supportedEffortLevels": ["low", "high"]}], "commands": [{"name": "compact", "description": "x"}], "account": {"subscriptionType": "Pro", "email": "someone@example.com"}}}})
            elif r["subtype"] == "get_context_usage":
                out({"type": "control_response", "response": {"subtype": "success", "request_id": d["request_id"], "response": {"totalTokens": 1000, "maxTokens": 10000}}})
            elif r["subtype"] == "interrupt":
                out({"type": "result", "subtype": "error_during_execution", "is_error": True})
            else:
                said.append(r)
        elif d["type"] == "user":
            t = d["message"]["content"][0]["text"]
            out({"type": "system", "subtype": "init", "session_id": sid})
            out({"type": "brand_new_thing", "x": 1})
            if "crash" in t:
                sys.stderr.write("boom token=abcdef123456\n")
                sys.exit(3)
            if "slow" in t:  # Waits for steering or a stop
                continue
            if "quota" in t:
                out({"type": "result", "subtype": "success", "is_error": True, "result": "You've hit your usage limit"})
                continue
            if "background" in t:  # The owner finishes first, then its helper asks for approval in the background
                text("handed to a helper")
                out({"type": "result", "subtype": "success", "result": "ok"})
                out({"type": "control_request", "request_id": "k1", "request": {"subtype": "can_use_tool", "agent_id": "a1", "tool_name": "Bash", "input": {"command": "ls"}}})
                r = next(x for x in it if x["type"] == "control_response")["response"]["response"]
                out({"type": "system", "subtype": "init", "session_id": sid})
                text("helper " + r["behavior"])
                out({"type": "result", "subtype": "success", "result": "ok"})
                continue
            if "change" in t:
                out({"type": "assistant", "message": {"id": "m", "content": [{"type": "tool_use", "id": "t1", "name": "Edit", "input": {"file_path": os.getcwd() + "/a.txt", "old_string": "a", "new_string": "b"}}]}})
                out({"type": "control_request", "request_id": "p1", "request": {"subtype": "can_use_tool", "tool_name": "Edit", "input": {"file_path": os.getcwd() + "/a.txt", "old_string": "a", "new_string": "b"}, "permission_suggestions": [{"type": "setMode", "destination": "projectSettings"}]}})
                r = next(it)["response"]["response"]
                if r["behavior"] == "allow":
                    out({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "content": "ok"}]}, "tool_use_result": {"structuredPatch": [{"oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1, "lines": ["-a", "+b"]}]}})
                else:
                    out({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "content": r["message"], "is_error": True}]}})
                text("changed" + json.dumps(r.get("updatedPermissions") or [], ensure_ascii=False))
            else:
                text("got: " + t)
            out({"type": "result", "subtype": "success", "result": "ok"})


def codex():
    n, waiting = 0, None
    note = lambda m, **p: out({"method": m, "params": {"threadId": "x-1", **p}})  # noqa: E731

    def done(t):
        note("item/completed", item={"type": "agentMessage", "id": "a", "text": t})
        note("thread/tokenUsage/updated", tokenUsage={"last": {"totalTokens": 50}, "modelContextWindow": 200})
        note("turn/completed", turn={"id": "u", "status": "completed"})
    for d in rows():
        m, id, p = d.get("method"), d.get("id"), d.get("params") or {}
        ok = lambda r: out({"id": id, "result": r})  # noqa: E731, B023
        if m == "initialize":
            ok({})
        elif m == "model/list":
            ok({"data": [{"id": "g", "displayName": "G", "supportedReasoningEfforts": [{"reasoningEffort": "low"}], "isDefault": True}, {"id": "h", "hidden": True}]})
        elif m == "account/read":
            ok({"account": {"type": "chatgpt", "planType": "plus", "email": "someone@example.com"}})
        elif m in ("thread/start", "thread/resume"):
            ok({"thread": {"id": "x-1", "path": ""}})
        elif m == "turn/start":
            ok({"turn": {"id": "u"}})
            note("turn/started", turn={"id": "u"})
            out({"method": "turn/started", "params": {"threadId": "kid", "turn": {"id": "k"}}})  # A helper's turn, must not get mixed in
            t = p["input"][0]["text"]
            note("item/reasoning/summaryTextDelta", itemId="r", delta="looking first")
            if "slow" in t:
                continue
            if "Run" in t:
                note("item/started", item={"type": "commandExecution", "id": "e1", "command": "/bin/zsh -lc 'npm test'", "commandActions": [{"type": "unknown"}]})
                waiting = "e1"
                out({"id": "q1", "method": "item/commandExecution/requestApproval", "params": {"threadId": "x-1", "itemId": "e1", "command": "npm test"}})
            else:
                done("got: " + t)
        elif m == "turn/steer":
            ok({"turnId": "u"})
            done("steered: " + p["input"][0]["text"])
        elif m == "turn/interrupt":
            ok({})
            note("turn/completed", turn={"id": "u", "status": "interrupted"})
        elif m == "review/start":
            ok({})
            note("item/completed", item={"type": "exitedReviewMode", "id": "v", "review": "no problems"})
            note("turn/completed", turn={"id": "u", "status": "completed"})
        elif id == "q1":
            note("item/commandExecution/outputDelta", itemId=waiting, delta="1 passed\n")
            note("item/completed", item={"type": "commandExecution", "id": waiting, "status": "completed" if d["result"]["decision"].startswith("accept") else "declined", "exitCode": 0, "aggregatedOutput": "1 passed\n"})
            done(d["result"]["decision"])
        n += 1


def acp():
    up = lambda **u: out({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "g-1", "update": u}})  # noqa: E731
    turn = None
    for d in rows():
        m, id = d.get("method"), d.get("id")
        ok = lambda r, i=None: out({"jsonrpc": "2.0", "id": i or id, "result": r})  # noqa: E731, B023
        if m == "initialize":
            ok({"agentInfo": {"version": "1.6.4"}, "agentCapabilities": {"promptCapabilities": {"image": True}, "sessionCapabilities": {"resume": {}}}})
        elif m in ("session/new", "session/resume"):
            ok({"sessionId": "g-1", "modes": {"currentModeId": "default", "availableModes": [{"id": "default"}, {"id": "accept-edits"}]}, "models": {"availableModels": [{"modelId": "gem", "name": "Gem"}]}})
            up(sessionUpdate="available_commands_update", availableCommands=[{"name": "compact", "description": "x"}])
        elif m == "session/set_mode":
            ok({})
        elif m == "session/prompt":
            turn = id
            up(sessionUpdate="agent_thought_chunk", content={"type": "text", "text": "hmm"})
            up(sessionUpdate="session_info_update", title="A good title")
            up(sessionUpdate="tool_call", toolCallId="s", name="update_steps", rawInput={"steps": [{"title": "one", "status": "done"}, {"title": "two", "status": "in_progress"}]})
            up(sessionUpdate="tool_call", toolCallId="w", name="edit_file", kind="edit", title="File a.txt", status="in_progress", rawInput={"Path": "a.txt", "Target": "a", "Replacement": "b"})
            out({"jsonrpc": "2.0", "id": "r1", "method": "session/request_permission", "params": {"sessionId": "g-1", "toolCall": {"toolCallId": "w", "kind": "edit", "rawInput": {"Path": "a.txt", "Target": "a", "Replacement": "b"}}, "options": [{"optionId": "yes", "kind": "allow_once"}, {"optionId": "no", "kind": "reject_once"}]}})
        elif m == "session/cancel":
            ok({"stopReason": "cancelled"}, turn)
        elif id == "r1":
            o = d["result"]["outcome"]
            if o["outcome"] == "selected":
                up(sessionUpdate="tool_call_update", toolCallId="w", status="completed", content=[{"type": "diff", "path": "a.txt", "oldText": "a\n", "newText": "b\n"}])
                up(sessionUpdate="agent_message_chunk", content={"type": "text", "text": "chose " + o["optionId"]})
                up(sessionUpdate="usage_update", used=3, size=9)
                ok({"stopReason": "end_turn"}, turn)


def account(*args):
    """Signing in and out, and the list of MCP servers, kept in files in the (fake) home folder."""
    mark = os.path.join(os.path.expanduser("~"), ".fake-signed-in")
    if args[:1] == ("mcp",):
        with open(os.path.expanduser("~/mcp.log"), "a") as f:
            f.write(" ".join(args) + "\n")
    elif "status" in args or "--status" in args:
        on = os.path.exists(mark)
        print(json.dumps({"loggedIn": on}) if args[0] == "auth" else "Logged in" if on else "Not logged in")
        sys.exit(0 if on else 1)
    else:
        print("Open https://example.com/sign-in?code=1 in your browser", flush=True)
        if sys.stdin.readline().strip() != "1234":
            sys.exit(1)
        open(mark, "w").close()


if sys.argv[1:2] and sys.argv[1] in ("auth", "login", "mcp"):
    account(*sys.argv[1:])
elif "--version" in sys.argv:
    print("fake " + os.environ.get("FAKE_VERSION", "1.0.0"))
elif "update" in sys.argv:
    print("updated token=abcdef123456")
elif "models" in sys.argv:
    print("gem-pro  Gem Pro")
elif "app-server" in sys.argv:
    codex()
elif "acp" in sys.argv or "--acp" in sys.argv:
    acp()
else:
    claude()
