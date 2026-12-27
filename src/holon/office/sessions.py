"""Reads session records: all three vendors keep them on this computer. Read-only, and only what was added since last time.

None of the formats is a public contract, so everything about them lives in this one file; when a format changes, only this file changes.
"""
from __future__ import annotations

import collections
import glob
import json
import os
import re
import sqlite3
from datetime import datetime
from pathlib import Path
from urllib.parse import quote, unquote, urlparse

from ..i18n import tr

TAIL, DAY = 3_000_000, 86400
KEEP_DAYS = 45


def ts(s) -> float:
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0


def clip(s, n: int) -> str:
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    return s if len(s) <= n else s[: n - 1] + "…"


def plain(s, n: int = 900) -> str:
    """Strips Markdown links and symbols, keeps the words people read."""
    s = re.sub(r"```.*?```", "", s or "", flags=re.S)
    s = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"^[ \t]*\|?[ \t:|-]*\|[ \t:|-]*(\n|$)|^[ \t]*-{3,}[ \t]*(\n|$)", "", s, flags=re.M)
    s = re.sub(r"^[ \t]*\|(.*)\|[ \t]*$", lambda m: tr(": ").join(c.strip() for c in m[1].split("|") if c.strip()), s, flags=re.M)
    s = re.sub(r"[*`#>]+", "", s)
    s = re.sub(r"\n{3,}", "\n\n", s).strip()
    return s if len(s) <= n else s[:n].rsplit("\n", 1)[0].rstrip() + "\n…"


# ---------------------------------------------------------------- What an action is
# The kind decides the animation: type / read / find / web / run command / test / build
# draw / board write on the whiteboard / say send a helper / think / git save a version / fetch install packages / look at pictures or a browser / pack compact memory / wait for helpers

def command(cmd: str) -> tuple[str, str]:
    c = cmd or ""
    for pre in ("/bin/zsh -lc ", "/bin/bash -lc ", "bash -lc ", "zsh -lc "):
        if c.startswith(pre):
            c = c[len(pre):].strip("'\"")
    if re.search(r"\b(pytest|vitest|jest|playwright|unittest|rspec|phpunit)\b|\b(npm|pnpm|yarn|bun|cargo|go|swift|dotnet|mvn|gradle)\s+(run\s+)?test", c):
        return "test", tr("Run the tests")
    if re.search(r"\b(npm|pnpm|yarn|bun)\s+(run\s+)?build|\bvite build|\bxcodebuild|\bmake\b|\bcargo build|\bgo build|\btsc\b|\bdocker build", c):
        return "build", tr("Build")
    if re.search(r"\b(npm|pnpm|yarn|bun|pip3?|uv|cargo|brew|gem|poetry)\s+(install|i|add|sync|ci)\b", c):
        return "fetch", tr("Install packages")
    if re.match(r"\s*(cat|sed -n|head|tail|less|nl)\b", c):
        return "read", tr("Read files")
    if re.match(r"\s*(rg|grep|find|ls|tree|fd)\b", c):
        return "find", tr("Search files")
    if re.match(r"\s*(curl|wget)\b", c):
        return "web", tr("Fetch a page")
    if re.search(r"\bgit\s+(commit|push|merge|rebase|tag|stash|cherry-pick)\b", c):
        return "git", tr("Save a version")
    if re.match(r"\s*git\b", c):
        return "read", tr("Look at the history")
    c = re.sub(r"^\s*(cd\s+(\"[^\"]*\"|\S+)\s*(&&|;)\s*|[A-Z_]+=\S+\s+)+", "", c)
    m = re.match(r"[\w./~-]+", c.strip())
    return "run", tr("Run ") + os.path.basename(m[0]) if m and os.path.basename(m[0]) else tr("Run a command")


def describe(name: str, i: dict) -> tuple[str, str, str]:
    """One Claude Code tool call → (kind, a phrase for people, the file it changes)."""
    i = i if isinstance(i, dict) else {}
    f = str(i.get("file_path") or i.get("notebook_path") or "")
    if name in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
        return "type", tr("Edit ") + os.path.basename(f), f
    if name == "Read":
        return "read", tr("Read ") + os.path.basename(f), ""
    if name in ("Grep", "Glob"):
        return "find", tr("Search for ") + str(i.get("pattern", "")), ""
    if name == "Bash":
        k, t = command(str(i.get("command") or ""))
        return k, str(i.get("description") or t), ""
    if name == "WebSearch":
        return "web", tr("Search the web for ") + str(i.get("query", "")), ""
    if name == "WebFetch":
        return "web", tr("Look at ") + urlparse(str(i.get("url", ""))).netloc, ""
    if name in ("Agent", "Task"):
        return "say", tr("Send a helper: ") + str(i.get("description", "")), ""
    if name in ("TaskOutput", "BashOutput", "Monitor"):
        return "wait", tr("Wait for the result"), ""
    if name.startswith("mcp__holon__"):
        w = "update" in name or "propose" in name or "log" in name
        return ("board" if w else "read"), (tr("Write progress back") if "update" in name else tr("Propose a decision") if "propose" in name else tr("Make a note") if w else tr("Read the shared ledger")), ""
    if name.startswith("mcp__"):
        return ("draw" if re.search(r"image|draw|design", name) else "look" if re.search(r"browser|chrome|screenshot|playwright", name) else "run"), tr("Use ") + name.split("__")[1], ""
    return "run", tr("Use ") + name, ""


def describe_agy(name: str, i: dict) -> tuple[str, str, str]:
    """One Antigravity tool call. Session records and ACP use the same names."""
    i = i if isinstance(i, dict) else {}

    def arg(*keys):
        v = str(next((i[k] for k in keys if i.get(k)), ""))
        return v[1:-1] if len(v) > 1 and v[0] == v[-1] == '"' else v
    f = arg("Path", "TargetFile", "AbsolutePath", "path")
    if name in ("edit_file", "write_file", "replace_file_content", "write_to_file", "multi_replace_file_content"):
        return "type", tr("Edit ") + os.path.basename(f), f
    if name in ("read_file", "view_file"):
        return ("look" if re.search(r"\.(png|jpe?g|webp|gif)$", f, re.I) else "read"), tr("Read ") + (os.path.basename(f) or tr("a file")), ""
    if name in ("grep_search", "find_by_name", "list_dir", "codebase_search"):
        return "find", tr("Search for ") + (arg("Query", "Pattern") or os.path.basename(f) or tr("a file")), ""
    if name == "run_command":
        k, t = command(arg("CommandLine", "command"))
        return k, arg("toolSummary") or t, ""
    if name == "search_web":
        return "web", tr("Search the web for ") + arg("query", "Query"), ""
    if name == "read_url_content":
        return "web", tr("Look at ") + urlparse(arg("Url", "url")).netloc, ""
    if name == "generate_image":
        return "draw", tr("Draw a picture"), ""
    if name == "invoke_subagent":
        return "say", tr("Send a helper: ") + (arg("Role") or arg("TypeName")), ""
    if name in ("manage_subagents", "manage_task"):
        return "wait", tr("Wait for the result"), ""
    if name == "send_message":
        return "say", tr("Talk to a helper"), ""
    if name == "update_focus":
        return "think", clip(arg("focus", "Focus", "title", "TaskName") or tr("Change focus"), 40), ""
    if "chrome" in name or "browser" in name:
        return "look", tr("Look at the browser"), ""
    if name == "call_mcp_tool" or name.startswith("mcp"):
        return "run", tr("Use ") + (arg("ServerName") or name.split("_")[1] if "_" in name else tr("a tool")), ""
    return "run", tr("Use ") + name, ""


def steps(v) -> list[tuple[str, str]]:
    """Antigravity's checklist: JSON text in the records, a list over ACP."""
    if isinstance(v, str):
        try:
            v = json.loads(v)
        except ValueError:
            return []
    return [(str(x.get("title") or ""), {"done": "completed"}.get(x.get("status"), str(x.get("status") or ""))) for x in v or [] if isinstance(x, dict)]


class Session:
    """One session. turn: run working / done turn finished / stop was stopped / limit out of quota / fail error"""

    def __init__(self, family, sid, path="", cwd=None, title="", start=0):
        self.family, self.sid, self.path, self.cwd, self.title, self.start = family, sid, path, cwd, title, start
        self.pos, self.last, self.turn, self.since, self.said, self.ask, self.todo = None, 0, "done", 0, "", None, None
        self.pending, self.acts, self.files, self.steps = {}, collections.deque(maxlen=40), collections.OrderedDict(), 0
        self.log, self.quiet, self.side = None, False, False  # side: this is a helper's record
        self.helpers: list[Helper] = []
        self.told, self.ctx, self.stamp = "", None, 0.0  # The last thing the person said; context used (used, total)

    # ---- Recording, shared by all sources

    def act(self, t, kind, text, key=None):
        self.acts.append({"k": kind, "t": clip(text, 44), "at": t, "id": key})
        self.steps += 1

    def wrote(self, t, path):
        if path and not path.startswith(("/tmp", "/private/tmp")):
            self.files.pop(path, None)
            self.files[path] = t

    def fail(self, key):
        for a in self.acts:
            if a["id"] == key:
                a["err"] = True

    def todos(self, items):
        doing = next((c for c, s in items if s in ("in_progress", "inProgress")), "")
        self.todo = {"done": sum(s == "completed" for _, s in items), "total": len(items), "now": clip(doing, 60)} if items else None

    # ---- Reading files

    def refresh(self):
        try:
            size = os.path.getsize(self.path)
        except OSError:
            return
        if self.pos is None:
            self.head()
            self.pos = max(0, size - TAIL)
            skip = self.pos > 0
        else:
            skip = False
            if size < self.pos:  # The file was rewritten
                self.pos = 0
        if size <= self.pos:
            return
        self.head()  # In a brand-new record the first lines may not say yet which project it belongs to
        with open(self.path, "rb") as f:
            f.seek(self.pos)
            if skip:
                f.readline()
            while True:
                at, line = f.tell(), f.readline()
                if not line.endswith(b"\n"):
                    self.pos = at
                    break
                if len(line) > 1_500_000:
                    continue
                try:
                    d = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(d, dict):
                    continue
                before = self.acts[-1] if self.acts else None
                try:
                    getattr(self, self.family)(d)
                except (AttributeError, KeyError, TypeError, IndexError):  # Skip a line that makes no sense, keep the rest
                    continue
                if self.log is not None:
                    self.note(before)

    def note(self, before):
        """For the rewind: note every change of state or action."""
        st = "ask" if self.ask else {"run": "work", "done": "done", "limit": "limit"}.get(self.turn, "stopped")
        a = self.acts[-1] if self.acts else None
        new = a is not None and a is not before
        if not self.last or (not new and self.log and self.log[-1][1] == st):
            return
        k, t = (a["k"], a["t"]) if new and st == "work" else ("think", "")
        if self.log and self.log[-1][1] == st and self.log[-1][3] == t and self.last - self.log[-1][0] < 30:
            return
        self.log.append([round(self.last), st, k, t or (clip(self.ask["q"], 40) if self.ask else "")])

    def head(self):
        if self.cwd and self.start:
            return
        with open(self.path, "rb") as f:
            for _ in range(60):
                line = f.readline()
                if not line:
                    break
                try:
                    d = json.loads(line)
                except ValueError:
                    continue
                self.cwd = self.cwd or d.get("cwd")
                self.start = self.start or ts(d.get("timestamp") or d.get("created_at"))
                if self.cwd and self.start:
                    break

    # ---- Claude Code

    def claude(self, d):
        k = d.get("type")
        if k == "ai-title":
            self.title = d.get("aiTitle") or self.title
        if k == "custom-title":
            self.title = d.get("customTitle") or self.title
        if k not in ("user", "assistant") or (d.get("isSidechain") and not self.side):
            return
        t, body = ts(d.get("timestamp")), (d.get("message") or {}).get("content")
        parts = body if isinstance(body, list) else [{"type": "text", "text": body or ""}]
        if k == "user":
            results = [p for p in parts if isinstance(p, dict) and p.get("type") == "tool_result"]
            for p in results:
                self.pending.pop(p.get("tool_use_id"), None)
                if self.ask and self.ask["id"] == p.get("tool_use_id"):
                    self.ask = None
                if p.get("is_error"):
                    self.fail(p.get("tool_use_id"))
            text = " ".join(p.get("text") or "" for p in parts if isinstance(p, dict) and p.get("type") == "text")
            if "[Request interrupted" in text:
                self.turn, self.pending, self.ask = "stop", {}, None
            elif not results:
                if d.get("isMeta") or text.lstrip().startswith(("<command-", "<local-command")):
                    return
                self.turn, self.since, self.ask, self.pending, self.steps = "run", t, None, {}, 0
                self.told = clip(text, 200)
            self.last = t or self.last
            return
        self.last = t or self.last
        for p in parts:
            if p.get("type") == "text" and (p.get("text") or "").strip():
                self.said = p["text"]
            if p.get("type") == "tool_use":
                self.claude_tool(t, p)
        if d.get("isApiErrorMessage"):
            self.turn = "limit" if re.search(r"limit|额度", self.said, re.I) else "fail"
        elif (d.get("message") or {}).get("stop_reason") in ("end_turn", "stop_sequence", "refusal"):
            self.turn, self.pending = "done", {}
        else:
            self.turn = "run"

    def claude_tool(self, t, p):
        n, i, key = p.get("name") or "", p.get("input") or {}, p.get("id")
        self.pending[key] = (n, t)
        if n == "TodoWrite":
            self.todos([(x.get("content"), x.get("status")) for x in i.get("todos") or []])
        elif n == "AskUserQuestion":
            q = (i.get("questions") or [{}])[0]
            self.ask = {"id": key, "q": q.get("question", ""), "options": [o.get("label") for o in q.get("options") or []]}
        elif n == "ExitPlanMode":
            self.ask = {"id": key, "q": tr("The plan is ready and waits for your OK"), "options": []}
        else:
            k, text, f = describe(n, i)
            self.act(t, k, text, key)
            self.wrote(t, f)

    # ---- Codex

    def codex(self, d):
        p, t = d.get("payload") or {}, ts(d.get("timestamp"))
        k = p.get("type")
        if d.get("type") == "response_item":
            n = p.get("name")
            if k in ("function_call", "custom_tool_call"):
                self.last = t or self.last
                if n in ("request_user_input_async", "request_user_input"):
                    try:
                        q = json.loads(p.get("arguments") or "{}")["questions"][0]
                    except (ValueError, KeyError, IndexError):
                        q = {}
                    self.ask = {"id": p.get("call_id"), "q": q.get("question") or q.get("title") or tr("Has a question for you"),
                                "options": [o.get("label") if isinstance(o, dict) else str(o) for o in q.get("options") or []]}
                elif n == "update_plan":
                    try:
                        self.todos([(x.get("step"), x.get("status")) for x in json.loads(p.get("arguments") or "{}").get("plan") or []])
                    except ValueError:
                        pass
                else:
                    self.pending[p.get("call_id")] = (n, t)
            elif k in ("function_call_output", "custom_tool_call_output"):
                self.pending.pop(p.get("call_id"), None)
                self.last = t or self.last
            return
        if d.get("type") != "event_msg":
            return
        if k == "task_started":
            self.turn, self.since, self.pending, self.steps, self.last = "run", t, {}, 0, t
        elif k == "task_complete":
            self.turn, self.pending, self.last = "done", {}, t
            self.said = p.get("last_agent_message") or self.said
        elif k == "turn_aborted":
            self.turn, self.pending, self.last = "stop", {}, t
        elif k == "token_count":
            i = p.get("info") or {}
            if i.get("model_context_window"):
                self.ctx = ((i.get("last_token_usage") or {}).get("total_tokens") or 0, i["model_context_window"])
            if (p.get("rate_limits") or {}).get("rate_limit_reached_type"):
                self.turn = "limit"
        elif k == "item_completed":
            self.last = t
            self.codex_item(t, p.get("item") or {})

    def codex_item(self, t, i):
        k = i.get("type")
        if k == "UserMessage":
            self.ask = None
            self.told = clip(" ".join(c.get("text") or "" for c in i.get("content") or [] if isinstance(c, dict)), 200)
        elif k == "AgentMessage":
            self.said = " ".join(c.get("text") or "" for c in i.get("content") or []) or self.said
        elif k == "CommandExecution":
            c = (i.get("parsed_cmd") or [{}])[0]
            kind = c.get("type")
            if kind == "read":
                a = ("read", tr("Read ") + str(c.get("name") or tr("a file")))
            elif kind in ("search", "list_files"):
                a = ("find", tr("Search for ") + str(c.get("query") or tr("a file")))
            else:
                a = command(str(c.get("cmd") or ""))
            self.act(t, *a)
            if i.get("exit_code") not in (0, None):
                self.acts[-1]["err"] = True
        elif k == "FileChange":
            for f in i.get("changes") or {}:
                self.act(t, "type", tr("Edit ") + os.path.basename(f))
                self.wrote(t, f)
        elif k == "WebSearch":
            self.act(t, "web", tr("Search the web for ") + str(i.get("query") or ""))
        elif k == "Extension":
            img = "image" in str(i.get("kind"))
            self.act(t, "draw" if img else "type", tr("Draw a picture") if img else tr("Use an extension"))
        elif k == "ImageView":
            self.act(t, "read", tr("Look at ") + os.path.basename(str(i.get("path") or "")))
        elif k == "McpToolCall":
            n = str(i.get("appName") or i.get("server"))
            self.act(t, "look" if re.search(r"browser|chrome|playwright", n, re.I) else "run", tr("Use ") + n)
        elif k in ("CollabAgentToolCall", "SubAgentActivity"):
            self.act(t, "wait" if i.get("tool") == "wait" else "say", tr("Wait for helpers") if i.get("tool") == "wait" else tr("Send a helper"))
        elif k == "ContextCompaction":
            self.act(t, "pack", tr("Tidy up memory"))

    # ---- Antigravity

    def agy(self, d):
        k, t = d.get("type"), ts(d.get("created_at"))
        self.last = max(self.last, t)
        if k == "USER_INPUT":
            self.turn, self.since, self.pending, self.steps, self.ask = "run", t, {}, 0, None
            self.told = clip(asked(d.get("content")), 200)
        elif k == "PLANNER_RESPONSE":
            if (d.get("content") or "").strip():
                self.said = d["content"]
            calls = d.get("tool_calls") or []
            for n, c in enumerate(calls):
                name, i = c.get("name") or "", c.get("args") or {}
                if name == "update_steps":
                    self.todos(steps(i.get("steps")))
                    continue
                kind, text, f = describe_agy(name, i)
                self.act(t, kind, text, f"{d.get('step_index')}:{n}")
                self.wrote(t, f)
            # No more tool calls: the turn is over, unless helpers are still out
            self.turn = "stop" if d.get("status") == "CANCELED" else "run" if calls else "done"
        elif k == "GENERIC":
            self.turn = "run"
            if d.get("status") == "ERROR" or d.get("exit_code") not in (0, None):
                if self.acts:
                    self.acts[-1]["err"] = True
        elif k == "SYSTEM_MESSAGE":
            self.turn = "run"


def asked(s) -> str:
    """Antigravity wraps what the person said in tags, followed by lots of environment details."""
    m = re.search(r"<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>", str(s or ""), re.S)
    return m[1] if m else re.sub(r"<([A-Z_]+)>.*?</\1>", "", str(s or ""), flags=re.S).strip()


# ---------------------------------------------------------------- Helpers: sub-agents an agent sends out by itself

class Helper:
    """A sub-agent. All three vendors keep its own record on this computer in the same format as the main session, so the same reader works."""

    def __init__(self, id, family, path, name="", task="", role=""):
        self.id, self.family, self.name, self.task, self.role = id, family, name, task, role
        self.s = Session(family, id, path, "-", start=1)
        self.s.side = True
        self.over = False  # Its owner says it has ended
        self.cut = 0.0  # Its program was closed at this moment

    def state(self, now) -> str:
        t = self.s.turn
        if t == "run" and self.s.last <= self.cut:
            return "gone"
        if self.over:
            return "fail" if t in ("fail", "limit") else "done"
        if t == "run":
            return "run" if now - self.s.last < 600 else "gone"
        return "fail" if t in ("fail", "limit", "stop") else "done"

    def view(self, now) -> dict:
        a = self.s.acts[-1] if self.s.acts else None
        return {"id": self.id[-12:], "name": self.name, "task": clip(self.task or self.s.told, 60), "role": self.role, "state": self.state(now), "steps": self.s.steps, "start": self.s.since, "last": self.s.last,
                "act": {**{k: v for k, v in a.items() if k != "id"}, **({"t": tr("Reporting back")} if a["t"] == tr("Talk to a helper") else {})} if a else None, "said": plain(self.s.said, 400)}


SHOWN = 150  # How long to stay after finishing, enough for the page to show the hand-in and the exit


# ---------------------------------------------------------------- Finding all sessions

def query(path, sql: str) -> list[dict]:
    if not os.path.exists(path):
        return []
    try:
        c = sqlite3.connect(f"file:{quote(str(path))}?mode=ro", uri=True, timeout=1)
        c.row_factory = sqlite3.Row
        try:
            return [dict(r) for r in c.execute(sql)]
        finally:
            c.close()
    except sqlite3.Error:
        return []


class Watcher:
    """home can be replaced; tests point it at a fake home directory."""

    def __init__(self, home: Path | None = None):
        self.home = Path(home or Path.home())
        self.items: dict[str, Session] = {}
        self.kids: dict[str, Helper] = {}

    def scan(self, now: float) -> list[Session]:
        return [s for s in (*self._claude(now), *self._codex(now), *self._agy(now)) if s.last and s.cwd]

    def _claude(self, now):
        for f in glob.glob(glob.escape(str(self.home / ".claude" / "projects")) + "/*/*.jsonl"):
            try:
                if now - os.path.getmtime(f) > KEEP_DAYS * DAY:
                    continue
                s = self.items.setdefault(f, Session("claude", os.path.basename(f)[:-6], f))
                s.refresh()
                if now - s.last < 3600:
                    s.helpers = self._claude_kids(f[:-6], now)
            except OSError:
                continue
            yield s

    def _claude_kids(self, folder, now) -> list[Helper]:
        out = []
        try:
            files = [e.path for e in os.scandir(folder + "/subagents") if e.name.endswith(".jsonl") and now - e.stat().st_mtime < 900]
        except OSError:
            return out
        for f in files:
            h = self.kids.get(f)
            if not h:
                h = self.kids[f] = Helper(os.path.basename(f)[:-6], "claude", f)
            if not h.over:
                try:
                    m = json.loads(Path(f[:-6] + ".meta.json").read_text("utf-8"))
                    h.task, h.role, h.over = m.get("description") or "", m.get("agentType") or "", bool(m.get("finished"))
                except (OSError, ValueError, AttributeError):
                    pass
            h.s.refresh()
            if h.state(now) == "run" or now - h.s.last < SHOWN:
                out.append(h)
        return sorted(out, key=lambda h: h.s.since)

    def _codex(self, now):
        rows = query(self.home / ".codex" / "state_5.sqlite", "select * from threads")
        kids: dict[str, list[Helper]] = collections.defaultdict(list)
        for r in rows:
            if str(r.get("source")).startswith("{"):
                try:
                    f = r["rollout_path"]
                    if now - os.path.getmtime(f) > 900:
                        continue
                    sp = json.loads(r["source"])["subagent"]["thread_spawn"]
                    h = self.kids.get(f)
                    if not h:
                        task = str(r.get("agent_path") or "").split("/")[-1].replace("_", " ")
                        h = self.kids[f] = Helper(r["id"], "codex", f, str(r.get("agent_nickname") or ""), task, str(r.get("agent_role") or ""))
                    h.s.refresh()
                    if h.state(now) == "run" or now - h.s.last < SHOWN:
                        kids[sp["parent_thread_id"]].append(h)
                except (ValueError, KeyError, TypeError, OSError):
                    continue
        for r in rows:
            try:
                if str(r["source"]).startswith("{") or r["archived"] or now - r["updated_at"] > KEEP_DAYS * DAY:
                    continue
                s = self.items.setdefault(r["rollout_path"], Session("codex", r["id"], r["rollout_path"], r["cwd"], start=r["created_at"]))
                s.title = tr("Session in a group discussion") if r["source"] == "exec" else (r.get("name") or r.get("title") or "")
                s.helpers = sorted(kids.get(r["id"], []), key=lambda h: h.s.since)
                s.refresh()
            except (KeyError, TypeError, OSError):
                continue
            yield s

    def _agy(self, now):
        bases = [self.home / ".gemini" / a for a in ("antigravity", "antigravity-cli")]
        rows: dict[str, dict] = {}
        for b in bases:  # The same session may appear in two stores; the newer one wins
            for r in query(b / "conversation_summaries.db", "select * from conversation_summaries"):
                try:
                    r["t"] = ts(r["last_modified_time"])
                    old = rows.get(r["conversation_id"])
                    if not old or r["t"] > old["t"]:
                        rows[r["conversation_id"]] = r
                except (KeyError, TypeError):
                    continue

        def side(id, *rest):
            """Use the store that has this session's own folder."""
            ps = [b.joinpath("brain", id, ".system_generated", *rest) for b in bases]
            return next((p for p in ps if p.exists()), ps[0])
        kids: dict[str, list[Helper]] = collections.defaultdict(list)
        for id, r in rows.items():
            up = r.get("parent_conversation_id")
            if not up or now - r["t"] > 900:
                continue
            h = self.kids.setdefault("agy:" + id, Helper(id, "agy", "", "", "", str(r.get("agent_name") or "")))
            if not h.task:
                try:
                    h.task = json.loads(side(up, "subagents", f"{id}.json").read_text("utf-8"))["subagentDescriptor"]["role"]
                except (OSError, ValueError, KeyError, TypeError):
                    pass
            h.s.path = str(side(id, "logs", "transcript.jsonl"))
            h.s.refresh()
            h.s.last = max(h.s.last, r["t"])
            h.over = not r["not_fully_idle"] and now - r["t"] > (3 if h.s.turn != "run" else 25)  # During a long command the store also shows it as idle
            if h.state(now) == "run" or now - h.s.last < SHOWN:
                kids[up].append(h)
        for id, r in rows.items():
            try:
                t, uri = r["t"], r["workspace_uris"] or ""
                if not uri or now - t > KEEP_DAYS * DAY or r["nesting_depth"] or r["non_top_level"] or not (r["title"] or r["not_fully_idle"]):
                    continue
                s = self.items.get("agy:" + id)
                if not s:
                    s = self.items["agy:" + id] = Session("agy", id, "", unquote(urlparse(json.loads(uri)[0]).path))
                s.path = str(side(id, "logs", "transcript.jsonl"))
                s.title, s.quiet, s.helpers = r["title"], not os.path.exists(s.path), sorted(kids.get(id, []), key=lambda h: h.s.since)
                if s.quiet:  # Old sessions without step records have only a title and a step count
                    s.start, s.last, s.steps, s.turn = s.start or t, t, r["step_count"], "run" if r["not_fully_idle"] else "done"
                else:
                    s.refresh()
                    s.start = s.start or s.last or t
                    s.last = max(s.last, t)
                    if r["not_fully_idle"]:
                        s.turn = "run"
                    elif s.turn == "run" and now - t > 25:
                        s.turn = "stop" if r["killed"] else "done"
                s.ask = {"id": "", "q": tr("A step is waiting for your approval"), "options": []} if r["has_waiting_steps"] else None
            except (KeyError, TypeError, ValueError, IndexError):
                continue
            yield s


# ---------------------------------------------------------------- The text of one conversation

def patch(hunks) -> str:
    """Claude's edit record → a common diff format."""
    return "\n".join(f"@@ -{h.get('oldStart')},{h.get('oldLines')} +{h.get('newStart')},{h.get('newLines')} @@\n" + "\n".join(h.get("lines") or []) for h in hunks or [])


def result(r) -> dict:
    """The part of a Claude tool result that people want to see."""
    if not isinstance(r, dict):
        return {"out": str(r or "")}
    if r.get("structuredPatch"):
        return {"diff": patch(r["structuredPatch"])}
    if r.get("type") == "create" and isinstance(r.get("content"), str):
        return {"diff": tr("@@ new file @@\n") + "\n".join("+" + x for x in r["content"].splitlines())}
    out = "\n".join(x for x in (r.get("stdout"), r.get("stderr")) if isinstance(x, str) and x)
    return {"out": out} if out else {}


OUT, DIFF = 2500, 9000


def transcript(family: str, path: str, limit: int = 40) -> list[dict]:
    """The last few turns: who said what, the steps in between, what each step changed or printed. Reads only the end of the file."""
    out: list[dict] = []
    calls: dict = {}
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            f.seek(max(0, size - 6_000_000))
            if size > 6_000_000:
                f.readline()
            lines = f.readlines()
    except OSError:
        return out

    def add(who, text, at):
        text = (text or "").strip()
        if text:
            out.append({"who": who, "t": text[:12000], "at": at, "acts": []})

    def step(kind, text, at, id=None, **more):
        if not out or out[-1]["who"] == "you":
            out.append({"who": "it", "t": "", "at": at, "acts": []})
        a = {"k": kind, "t": clip(text, 60)}
        out[-1]["acts"].append(a)
        if id:
            calls[id] = a
        fill(a, more)

    def fill(a, r):
        for k, n in (("out", OUT), ("diff", DIFF)):
            v = r.get(k)
            if a is not None and v:
                a[k] = v[:n] + ("\n…" if len(v) > n else "") if k == "diff" else ("…\n" if len(v) > n else "") + v[-n:]
        if a is not None and r.get("err"):
            a["err"] = True

    def claude(d, at):
        q = d.get("attachment") or {}  # Something said while it was busy, recorded as an attachment
        if d.get("type") == "attachment" and q.get("type") == "queued_command" and q.get("commandMode", "prompt") == "prompt" and (q.get("origin") or {}).get("kind", "human") == "human" and not d.get("isSidechain"):
            t = q.get("prompt")
            t = t if isinstance(t, str) else "\n".join(p.get("text") or "" for p in t or [] if p.get("type") == "text")
            if not t.lstrip().startswith("<"):
                add("you", t, at)
            return
        if d.get("type") not in ("user", "assistant") or d.get("isSidechain") or d.get("isMeta"):
            return
        body = (d.get("message") or {}).get("content")
        for p in body if isinstance(body, list) else [{"type": "text", "text": body or ""}]:
            if p.get("type") == "text":
                text = re.sub(r"<(system-reminder|ide_\w+)>.*?</\1>", "", p.get("text") or "", flags=re.S)
                if d["type"] == "user" and (text.lstrip().startswith(("<command-", "<local-command", "<task-")) or "[Request interrupted" in text):
                    continue
                add("you" if d["type"] == "user" else "it", text, at)
            elif p.get("type") == "tool_use" and p.get("name") != "TodoWrite":
                k, t, _ = describe(p.get("name") or "", p.get("input") or {})
                step(k, t, at, p.get("id"))
            elif p.get("type") == "tool_result":
                fill(calls.get(p.get("tool_use_id")), {**result(d.get("toolUseResult")), "err": p.get("is_error")})

    def codex(d, at):
        p = d.get("payload") or {}
        if d.get("type") != "event_msg" or p.get("type") != "item_completed":
            return
        i = p.get("item") or {}
        if i.get("type") in ("UserMessage", "AgentMessage"):
            add("you" if i["type"] == "UserMessage" else "it", " ".join(c.get("text") or "" for c in i.get("content") or [] if isinstance(c, dict)), at)
        elif i.get("type") == "FileChange" and isinstance(i.get("changes"), dict):
            for f, c in i["changes"].items():
                c = c if isinstance(c, dict) else {}
                step("type", tr("Edit ") + os.path.basename(f), at, None, diff=c.get("unified_diff") or (tr("@@ new file @@\n") + "\n".join("+" + x for x in str(c.get("content") or "").splitlines()) if c.get("content") else ""))
        else:
            s = Session("codex", "")
            s.codex_item(at, i)
            for a in s.acts:
                step(a["k"], a["t"], at, None, out=str(i.get("aggregated_output") or i.get("stdout") or ""), err=a.get("err"))

    def agy(d, at):
        k = d.get("type")
        if k == "USER_INPUT":
            add("you", asked(d.get("content")), at)
        elif k == "PLANNER_RESPONSE":
            add("it", d.get("content"), at)
            for n, c in enumerate(d.get("tool_calls") or []):
                if c.get("name") != "update_steps":
                    a, t, _ = describe_agy(c.get("name") or "", c.get("args") or {})
                    step(a, t, at, f"{d.get('step_index', 0) + 1 + n}")
                    calls[f"{d.get('step_index', 0) + 1 + n}"] = out[-1]["acts"][-1]
        elif k == "GENERIC":
            text = re.sub(r"^Created At:.*\n(Completed At:.*\n)?", "", d.get("content") or "")
            fill(calls.get(str(d.get("step_index"))), {"out": text, "err": d.get("status") == "ERROR" or d.get("exit_code") not in (0, None)})

    read = {"claude": claude, "codex": codex, "agy": agy}[family]
    for line in lines:
        if len(line) > 1_500_000:
            continue
        try:
            d = json.loads(line)
            read(d, ts(d.get("timestamp") or d.get("created_at")))
        except (ValueError, AttributeError, TypeError, KeyError):
            continue
    return out[-limit:]
