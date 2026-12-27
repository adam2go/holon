#!/usr/bin/env python3
"""A demo office with made-up projects and fake agents. Nothing of yours is read, nothing leaves the computer.

    uv run python tests/demo.py [--port 4390] [--lang en|zh] [--fresh]

Good for working on the page and for screenshots. --fresh starts at the welcome guide, with no agents installed.
"""
from __future__ import annotations

import argparse
import json
import os
import random
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

FAKE = Path(__file__).resolve().with_name("fake_agents.py")
TEXT = {
    "en": {"shop": "shop", "blog": "blog", "trip": "trip-planner", "coupon": "Coupons at checkout", "speed": "Home page under one second", "mail": "Order e-mails",
           "now": "Prices are calculated correctly, the page is still missing.", "next": "Build the checkout page.", "next2": "Measure first.",
           "one": "One coupon per order", "one_d": "An order can use one coupon.", "one_w": "The simplest rule. Ship it and see how people use it.",
           "ask_coupon": "Add coupons to the checkout", "said_coupon": "The price now includes the coupon. Next is the page.", "ask_speed": "Find out why the home page is slow",
           "look": "Compare image formats", "fix": "Fix the failing date test", "fixed": "Fixed: the test assumed a fixed time zone. All 42 tests pass.", "post": "Write a post about the new release",
           "q": "Which title do you prefer?", "map": "Show the route on a map", "intent": "## Goal\nA small shop that sells socks and stays fast.\n"},
    "zh": {"shop": "小店", "blog": "博客", "trip": "旅行计划", "coupon": "结算页支持优惠券", "speed": "首页一秒内打开", "mail": "订单邮件",
           "now": "价格已经算对了，还差界面。", "next": "做结算页的界面。", "next2": "先量一遍。", "one": "一单只能用一张优惠券", "one_d": "一单只能用一张优惠券。", "one_w": "规则最少，先上线看效果。",
           "ask_coupon": "给结算页加上优惠券", "said_coupon": "价格已经算上优惠券了，接下来做界面。", "ask_speed": "查一下首页为什么慢", "look": "比较几种图片格式", "fix": "修好日期那个失败的测试",
           "fixed": "修好了：测试写死了时区。42 个测试都通过。", "post": "写一篇新版本的介绍", "q": "你更喜欢哪个标题？", "map": "在地图上画出路线", "intent": "## 要做成什么\n一家卖袜子的小店，一直很快。\n"},
}
WORK = [("Read", {"file_path": "/x/src/checkout.ts"}), ("Edit", {"file_path": "/x/src/price.ts"}), ("Bash", {"command": "npm test"}), ("Grep", {"pattern": "coupon"}), ("Edit", {"file_path": "/x/src/Checkout.tsx"}),
        ("Bash", {"command": "npm run build"}), ("WebSearch", {"query": "checkout form accessibility"})]


def iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).isoformat().replace("+00:00", "Z")


class Claude:
    """One Claude Code session record. Like the two below, it can keep growing."""

    def __init__(self, home: Path, project: Path, sid: str, side: Path | None = None) -> None:
        self.cwd, self.sid, self.side, self.n = str(project), sid, side is not None, 0
        self.path = side or home / ".claude" / "projects" / project.name / f"{sid}.jsonl"
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def _add(self, t: float, kind: str, message: dict) -> None:
        with open(self.path, "a", encoding="utf-8") as f:
            f.write(json.dumps({"type": kind, "timestamp": iso(t), "cwd": self.cwd, "sessionId": self.sid, "message": {"role": kind, **message}, **({"isSidechain": True} if self.side else {})}, ensure_ascii=False) + "\n")

    def told(self, t: float, text: str) -> None:
        self._add(t, "user", {"content": text})

    def said(self, t: float, text: str) -> None:
        self._add(t, "assistant", {"content": [{"type": "text", "text": text}], "stop_reason": "end_turn"})

    def does(self, t: float, name: str, args: dict, answered: bool = True) -> None:
        self.n += 1
        self._add(t, "assistant", {"content": [{"type": "tool_use", "id": f"{self.sid}-{self.n}", "name": name, "input": args}], "stop_reason": "tool_use"})
        if answered:
            self._add(t + 0.5, "user", {"content": [{"type": "tool_result", "tool_use_id": f"{self.sid}-{self.n}", "content": "ok"}]})


class Codex:
    """One Codex session record."""

    def __init__(self, home: Path, project: Path, sid: str):
        self.path = home / ".codex" / "sessions" / f"rollout-{sid}.jsonl"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(home / ".codex" / "state_5.sqlite") as c:
            c.execute("create table if not exists threads (id, rollout_path, cwd, source, created_at, updated_at, title, archived)")
            c.execute("insert into threads values (?,?,?,?,?,?,?,0)", (sid, str(self.path), str(project), "cli", time.time() - 900, time.time(), sid))

    def _add(self, t: float, **payload) -> None:
        with open(self.path, "a", encoding="utf-8") as f:
            f.write(json.dumps({"type": "event_msg", "timestamp": iso(t), "payload": payload}, ensure_ascii=False) + "\n")

    def told(self, t: float, text: str) -> None:
        self._add(t, type="task_started")
        self._add(t, type="item_completed", item={"type": "UserMessage", "content": [{"type": "text", "text": text}]})

    def said(self, t: float, text: str) -> None:
        self._add(t, type="task_complete", last_agent_message=text)

    def does(self, t: float, name: str, args: dict) -> None:
        item = {"type": "FileChange", "changes": {args["file_path"]: {}}} if name == "Edit" else {"type": "WebSearch", "query": args["query"]} if name == "WebSearch" else {
            "type": "CommandExecution", "exit_code": 0, "parsed_cmd": [{"type": "read", "name": Path(args["file_path"]).name} if name == "Read" else {"type": "search", "query": args["pattern"]} if name == "Grep" else {"type": "unknown", "cmd": args["command"]}]}
        self._add(t, type="item_completed", item=item)


class Antigravity:
    """One Antigravity session record."""
    NAMES = {"Read": "read_file", "Edit": "edit_file", "Bash": "run_command", "Grep": "grep_search", "WebSearch": "search_web"}
    ARGS = {"file_path": "Path", "command": "CommandLine", "pattern": "Query", "query": "query"}

    def __init__(self, home: Path, project: Path, sid: str, title: str):
        base = home / ".gemini" / "antigravity-cli"
        self.path = base / "brain" / sid / ".system_generated" / "logs" / "transcript.jsonl"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(base / "conversation_summaries.db") as c:
            c.execute("create table if not exists conversation_summaries (conversation_id, title, step_count, last_modified_time, workspace_uris, nesting_depth, non_top_level, not_fully_idle, has_waiting_steps, killed, parent_conversation_id, agent_name)")
            c.execute("insert into conversation_summaries values (?,?,1,?,?,0,0,1,0,0,'','')", (sid, title, iso(time.time()), json.dumps([project.as_uri()])))

    def _add(self, t: float, **step) -> None:
        with open(self.path, "a", encoding="utf-8") as f:
            f.write(json.dumps({"status": "DONE", "created_at": iso(t), "step_index": 0, **step}, ensure_ascii=False) + "\n")

    def told(self, t: float, text: str) -> None:
        self._add(t, type="USER_INPUT", content=f"<USER_REQUEST>\n{text}\n</USER_REQUEST>")

    def does(self, t: float, name: str, args: dict) -> None:
        self._add(t, type="PLANNER_RESPONSE", tool_calls=[{"name": self.NAMES[name], "args": {self.ARGS[k]: json.dumps(v) for k, v in args.items()}}])


def projects(base: Path, home: Path, x: dict) -> tuple[list[Path], list[Claude]]:
    from holon.ledger.store import Holon
    now = time.time()
    paths = [base / x[k] for k in ("shop", "blog", "trip")]
    for p in paths:
        (p / "src").mkdir(parents=True)
        (p / "src" / "price.ts").write_text("export const total = (order) => order.sum;\n")
        subprocess.run("git init -q && git add -A && git -c user.name=demo -c user.email=demo@example.com commit -qm start", shell=True, cwd=p, check=True)
    shop, blog, trip = paths
    (shop / "src" / "price.ts").write_text("export const total = (order) => order.sum - (order.coupon?.value ?? 0);\n")
    h = Holon.init(shop, x["shop"], lang=os.environ["HOLON_LANG"])
    intent = shop / ".holon" / "intent.md"
    intent.write_text(intent.read_text("utf-8").rstrip() + "\n\n" + x["intent"], "utf-8")
    h.update_goal("claude-code", title=x["coupon"], status="doing", now_text=x["now"], next_text=x["next"])
    h.update_goal("codex", title=x["speed"], status="todo", next_text=x["next2"])
    h.update_goal("claude-code", title=x["mail"], status="done")
    h.propose_decision("claude-code", x["one"], x["one_d"], x["one_w"])

    a = Claude(home, shop, "a1")
    a.told(now - 240, x["ask_coupon"])
    for i, (n, args) in enumerate(WORK[:4]):
        a.does(now - 200 + i * 30, n, args)
    a._add(now - 60, "assistant", {"content": [{"type": "text", "text": x["said_coupon"]}], "stop_reason": "tool_use"})
    a.does(now - 30, "Agent", {"description": x["look"]}, answered=False)
    a.does(now - 5, *WORK[1])
    kid = Claude(home, shop, "a1", home / ".claude" / "projects" / shop.name / "a1" / "subagents" / "agent-1.jsonl")
    kid.path.with_name("agent-1.meta.json").write_text(json.dumps({"description": x["look"], "agentType": "Explore"}))
    kid.told(now - 29, x["look"])
    kid.does(now - 4, *WORK[6])
    b = Codex(home, shop, "b1")
    b.told(now - 200, x["ask_speed"])
    b.does(now - 6, *WORK[2])
    c = Codex(home, blog, "c1")
    c.told(now - 900, x["fix"])
    c.does(now - 700, *WORK[2])
    c.said(now - 300, x["fixed"])
    d = Claude(home, blog, "d1")
    d.told(now - 400, x["post"])
    d.does(now - 200, "AskUserQuestion", {"questions": [{"question": x["q"], "options": [{"label": "A"}, {"label": "B"}]}]}, answered=False)
    e = Antigravity(home, trip, "e1", x["map"])
    e.told(now - 300, x["map"])
    e.does(now - 8, *WORK[0])
    return paths, [a, kid, b, e]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=4390)
    ap.add_argument("--lang", choices=("en", "zh"), default="en")
    ap.add_argument("--fresh", action="store_true")
    ap.add_argument("--home", help="keep the data here instead of a temporary folder")
    a = ap.parse_args()
    os.environ["HOLON_LANG"] = a.lang
    base = Path(a.home) if a.home else Path(tempfile.mkdtemp(prefix="holon-demo-"))
    user, data = base / "user", base / "data"
    for d in (user, data, base / "work"):
        d.mkdir(parents=True)
    if a.fresh:
        os.environ["HOME"] = str(user)
        from holon.agents import catalog
        catalog.folders = lambda: [f"{user}/.local/bin", "/usr/bin", "/bin"]
        slow = f"for i in 1 2 3; do echo \"Downloading, part $i of 3\"; sleep 1; done; mkdir -p ~/.local/bin; printf '#!/bin/sh\\nexec {sys.executable} {FAKE} \"$@\"\\n' > ~/.local/bin/%s; chmod +x ~/.local/bin/%s"
        catalog.install_cmd = lambda k: ["/bin/sh", "-c", slow.replace("%s", catalog.VENDORS[k].command)]
    else:
        for k in ("CLAUDE", "CODEX", "ANTIGRAVITY"):
            os.environ[f"HOLON_{k}_BIN"] = str(FAKE)
        (user / ".fake-signed-in").touch()

    import uvicorn

    from holon.office import quota, server, world
    from holon.office.paths import write_json
    world.TEMP = ()  # the demo lives in a temporary folder, which the office would normally ignore
    quota.Quota.loop = lambda self: None
    paths, busy = projects(base / "work", user, TEXT[a.lang])
    o = server.Office(data, user)
    o.cfg.patch({"onboarded": not a.fresh, "ui": {"light": "day", "lang": a.lang}, "projects": [{"path": str(p)} for p in paths]})
    if not a.fresh:
        now = time.time()
        for k, shift, week, hours in (("claude", 0.7, 0.55, 3.2), ("codex", 0.9, 0.8, 9), ("agy", 0.3, 0.1, 0.8)):
            o.quota.crew[k] = {"shift": {"left": shift, "reset": now + 9000}, "week": {"left": week, "reset": now + 300000}, "at": now, "name": k, "left": min(shift, week), "rate": 3, "hours": hours, "tight": None, "by": []}

    def live() -> None:
        while True:
            time.sleep(random.uniform(5, 9))
            for s in busy:
                s.does(time.time(), *random.choice(WORK))
    threading.Thread(target=live, daemon=True).start()
    write_json(data / "run.json", {"pid": os.getpid(), "port": a.port})
    print(server.link(data, a.port), flush=True)
    uvicorn.run(server.build(o, a.port), host="127.0.0.1", port=a.port, log_level="warning", timeout_graceful_shutdown=2)


if __name__ == "__main__":
    main()
