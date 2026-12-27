"""Starts each vendor's command-line program and talks to it both ways. Uses the program the owner is already signed in to; accounts and keys are never touched here.

Three drivers translate the vendors' protocols into one set of events for jobs.py:
  session {id}                         session id
  caps    {caps}                       what this version supports: models, commands, steering, pictures… taken from what it reports, never from a version number
  delta   {id, text}                   speech in progress, piece by piece
  message {text}                       a finished message
  think   {text}                       reasoning summary, piece by piece; some models only say "thinking" and text is empty
  tool    {id, kind, t, file, diff}    an action starts
  out     {id, text}                   output of a running command
  tool_end{id, err, out, diff, image}  the action ends, with its result
  plan    {items}                      checklist progress
  usage   {used, size}                 how much context is used
  note    {t, level}                   what it reports about itself: retries, model changes, compaction
  ask     {id, what, title, detail, diff, options, session}   needs approval or an answer; what is approve / question / plan
  ask_end {id}                         the question no longer needs an answer
  turn    {state, error}               run / done / stop / fail / limit
  back    {text}                       steering did not get in, queue it instead
  exit    {error}                      the program quit

Vendors keep adding message types. Unknown ones are skipped and only their names are kept in `unknown`, shown on the diagnostics page.

Four working modes, from strict to loose. Each vendor spells them differently; the mapping lives here:
  plan looks only and proposes · ask asks before every edit and command · edit edits freely, asks before commands · auto goes ahead and asks only when risky
"""
from __future__ import annotations

import base64
import collections
import contextlib
import difflib
import json
import mimetypes
import os
import re
import shlex
import signal
import subprocess
import threading
from pathlib import Path

from ..agents import catalog
from ..agents.catalog import clean_env
from ..i18n import tr
from .sessions import DIFF, OUT, clip, command, describe, describe_agy, result, steps

SECRET = re.compile(r"(?i)\b(sk-[\w-]{8,}|gh[pousr]_\w{20,}|AKIA\w{12,}|(?:api[_-]?key|token|password|secret)\s*[=:]\s*\S+)")
LIMIT = re.compile(r"usage limit|rate limit|quota|limit reached|额度", re.I)


def hide(s: str) -> str:
    """Masks anything that looks like a secret before showing it."""
    return SECRET.sub("••••", s or "")


def find(kind: str, cfg: dict) -> str | None:
    if kind in catalog.VENDORS:
        return catalog.find(kind, cfg.get("bin") or "")
    if cfg.get("bin"):
        p = os.path.expanduser(cfg["bin"])
        return p if os.access(p, os.X_OK) else None
    try:
        parts = shlex.split(cfg.get("command") or "")
    except ValueError:
        return None
    return catalog.which(os.path.expanduser(parts[0])) if parts else None


def unified(old: str, new: str) -> str:
    return "\n".join(x.rstrip("\n") for x in list(difflib.unified_diff((old or "").splitlines(), (new or "").splitlines(), lineterm="", n=2))[2:])


def tail(s, n=OUT) -> str:
    s = hide(str(s or ""))
    return ("…\n" if len(s) > n else "") + s[-n:]


def _signal(p: subprocess.Popen, force: bool) -> bool:
    """Stops a program together with everything it started. False when it is already gone."""
    if os.name == "nt":
        return subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True).returncode == 0
    try:
        os.killpg(p.pid, signal.SIGKILL if force else signal.SIGTERM)
        return True
    except (ProcessLookupError, PermissionError):
        return False


class Driver:
    def __init__(self, cfg: dict, cwd: str, emit):
        self.cfg, self.cwd, self.emit = cfg, cwd, emit
        self.proc: subprocess.Popen | None = None
        self.lock = threading.RLock()
        self.asks: dict[str, dict] = {}
        self.err: collections.deque = collections.deque(maxlen=12)
        self.closing = self.checking = False
        self.caps: dict = {"models": [], "commands": [], "steer": False, "images": False, "compact": False, "review": False, "account": ""}
        self.unknown: collections.Counter = collections.Counter()

    # ---- Implemented by subclasses

    def argv(self, b: str) -> list[str]: raise NotImplementedError
    def hello(self) -> None: ...
    def on(self, d: dict) -> None: raise NotImplementedError
    def say(self, text: str, images: list[str] = ()) -> None: raise NotImplementedError
    def steer(self, text: str, images: list[str] = ()) -> None: self.emit({"k": "back", "text": text})
    def interrupt(self) -> None: ...
    def compact(self) -> None: self.say("/compact")
    def review(self) -> None: self.say(tr("Review the uncommitted changes in this project: mistakes, missed cases, anything that could be simpler. Look only, do not change anything."))
    def set_mode(self, mode: str) -> bool: return False  # Returns True when the mode can change on the spot; otherwise the process is restarted
    def reply(self, ask: dict, choice: str, text: str, answers: dict) -> None: raise NotImplementedError

    # ---- Process

    def start(self, session: str | None) -> None:
        self.session = session
        b = find(self.cfg["kind"], self.cfg)
        if not b:
            raise FileNotFoundError(tr("{0} was not found on this computer. Check its path in the settings.", self.cfg['label']))
        self.proc = subprocess.Popen(self.argv(b), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=self.cwd, env=clean_env(), start_new_session=True)
        threading.Thread(target=self._errs, daemon=True).start()
        threading.Thread(target=self._read, daemon=True).start()
        self.hello()

    def _errs(self):
        with self.proc.stderr as f:
            for line in f:
                s = line.decode("utf-8", "replace").strip()
                if s:
                    self.err.append(s[:400])

    def _read(self):
        for line in self.proc.stdout:
            try:
                d = json.loads(line)
            except ValueError:
                continue
            if isinstance(d, dict):
                try:
                    self.on(d)
                except (AttributeError, KeyError, TypeError, IndexError, ValueError):  # The message shape changed: skip this one, keep the session alive
                    self.unknown[str(d.get("method") or d.get("type"))[:60] + tr("(the format has changed)")] += 1
        code = self.proc.wait()
        self.proc.stdout.close()
        with self.lock, contextlib.suppress(OSError):
            self.proc.stdin.close()
        self.emit({"k": "exit", "error": "" if self.closing or code == 0 else hide(clip(" ".join(list(self.err)[-3:]) or tr("exit code {0}", code), 300))})

    def send(self, o: dict) -> None:
        with self.lock:
            try:
                self.proc.stdin.write(json.dumps(o, ensure_ascii=False).encode() + b"\n")
                self.proc.stdin.flush()
            except (BrokenPipeError, OSError, ValueError):
                pass

    def can(self, **caps) -> None:
        self.caps.update(caps)
        self.emit({"k": "caps", "caps": self.caps})

    def close(self) -> None:
        self.closing = True
        p = self.proc
        if not p or p.poll() is not None:
            return
        for force, wait in ((False, 4), (True, 2)):
            if not _signal(p, force):
                return
            try:
                p.wait(wait)
                return
            except subprocess.TimeoutExpired:
                continue

    # ---- Asking for approval

    def ask(self, id: str, what: str, title: str, detail: str = "", options=None, session=True, diff: str = "", **raw):
        self.asks[id] = {"id": id, "what": what, **raw}
        for top in {self.cwd, os.path.realpath(self.cwd)}:  # Shorten paths of files inside the project
            detail = detail.removeprefix(top.rstrip("/") + "/")
        self.emit({"k": "ask", "id": id, "what": what, "title": hide(title), "detail": hide(detail)[:6000], "diff": hide(diff)[:DIFF], "options": options or [], "session": session})

    def decide(self, id: str, choice: str, text: str = "", answers: dict | None = None) -> bool:
        """choice: allow / session (allow for this session) / deny"""
        a = self.asks.pop(id, None)
        if not a:
            return False
        self.reply(a, choice, text, answers or {})
        self.emit({"k": "ask_end", "id": id, "choice": choice})
        return True

    def drop_asks(self):
        for id in list(self.asks):
            self.asks.pop(id, None)
            self.emit({"k": "ask_end", "id": id, "choice": "gone"})


# ---------------------------------------------------------------- Claude Code

class Claude(Driver):
    MODE = {"plan": "plan", "ask": "manual", "edit": "acceptEdits", "auto": "auto"}
    KNOWN = {"init", "status", "task_started", "task_progress", "task_notification", "task_updated", "compact_boundary", "api_retry", "hook_started", "hook_response", "hook_progress", "session_state_changed", "files_persisted"}

    def argv(self, b):
        a = [b, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
             "--permission-prompt-tool", "stdio", "--permission-mode", self.MODE[self.cfg["mode"]]]
        for k, f in (("model", "--model"), ("effort", "--effort")):
            if self.cfg.get(k):
                a += [f, self.cfg[k]]
        return a + (["--resume", self.session] if self.session else [])

    def hello(self):
        self.n, self.mid, self.stopped, self.thinking = 0, None, False, False
        self.control_out("initialize", id="init")

    def control_out(self, subtype, id=None, **more):
        self.n += 1
        self.send({"type": "control_request", "request_id": id or f"{subtype}-{self.n}", "request": {"subtype": subtype, **more}})

    def _user(self, text, images):
        parts = [{"type": "text", "text": text}]
        for f in images or ():
            parts.append({"type": "image", "source": {"type": "base64", "media_type": mimetypes.guess_type(f)[0] or "image/png", "data": base64.b64encode(Path(f).read_bytes()).decode()}})
        self.send({"type": "user", "message": {"role": "user", "content": parts}, "parent_tool_use_id": None})

    def say(self, text, images=()):
        self.emit({"k": "turn", "state": "run"})
        self._user(text, images)

    def steer(self, text, images=()):  # Sent while it is busy, it sees this before its next step
        self._user(text, images)

    def interrupt(self):
        self.stopped = True
        self.control_out("interrupt")

    def set_mode(self, mode):
        self.control_out("set_permission_mode", mode=self.MODE[mode])
        return True

    def on(self, d):
        t = d.get("type")
        if t == "system":
            self.system(d)
        elif t == "stream_event" and not d.get("parent_tool_use_id"):
            ev = d.get("event") or {}
            x, delta = ev.get("type"), ev.get("delta") or {}
            if x == "message_start":
                self.mid = (ev.get("message") or {}).get("id")
            elif x == "content_block_delta" and delta.get("type") == "text_delta":
                self.emit({"k": "delta", "id": f"{self.mid}:{ev.get('index')}", "text": delta.get("text", "")})
            elif x == "content_block_delta" and delta.get("type") == "thinking_delta":
                self.emit({"k": "think", "text": delta.get("thinking", "")})
            elif x == "content_block_start" and (ev.get("content_block") or {}).get("type") == "thinking":
                self.emit({"k": "think", "text": ""})
        elif t == "assistant":
            self.assistant(d)
        elif t == "user" and not d.get("parent_tool_use_id"):
            body = (d.get("message") or {}).get("content")
            for c in body if isinstance(body, list) else []:
                if isinstance(c, dict) and c.get("type") == "tool_result":
                    r = result(d.get("tool_use_result"))
                    pics = [x for x in c.get("content") or [] if isinstance(x, dict) and x.get("type") == "image"] if isinstance(c.get("content"), list) else []
                    self.emit({"k": "tool_end", "id": c.get("tool_use_id"), "err": bool(c.get("is_error")), "out": tail(r.get("out") or (c.get("content") if c.get("is_error") and isinstance(c.get("content"), str) else "")),
                               "diff": hide(r.get("diff") or "")[:DIFF], "pics": len(pics)})
        elif t == "control_request":
            self.control(str(d.get("request_id")), d.get("request") or {})
        elif t == "control_response":
            self.answered(d.get("response") or {})
        elif t == "control_cancel_request":
            if self.asks.pop(str(d.get("request_id")), None):
                self.emit({"k": "ask_end", "id": str(d.get("request_id")), "choice": "gone"})
        elif t == "result":
            ok, msg = d.get("subtype") == "success" and not d.get("is_error"), str(d.get("result") or d.get("subtype") or "")
            state = "stop" if self.stopped else "done" if ok else "limit" if LIMIT.search(msg) else "fail"
            if not ok and re.search(r"/login|not logged in|authentication", msg, re.I):
                msg = tr("Claude is not signed in. Sign in once first.")
            self.stopped = False
            if state != "done":  # Whatever is still open after a normal finish belongs to helpers in the background waiting for approval
                self.drop_asks()
            self.emit({"k": "turn", "state": state, "error": "" if state in ("done", "stop") else hide(clip(msg, 300))})
            self.control_out("get_context_usage")  # Counted locally, uses no quota
        elif t not in ("stream_event", "user", "rate_limit_event", "keep_alive", "tool_progress"):
            self.unknown[str(t)] += 1

    def system(self, d):
        x = d.get("subtype")
        if d.get("session_id") and x == "init":
            self.emit({"k": "session", "id": d["session_id"]})
            self.emit({"k": "turn", "state": "run"})  # When steering misses the current turn, it starts another turn by itself
        elif x == "status" and d.get("status") == "compacting":
            self.emit({"k": "note", "t": tr("Tidying up its memory"), "level": "pack"})
        elif x == "compact_boundary":
            self.emit({"k": "note", "t": tr("Memory tidied up"), "level": "pack"})
        elif x == "api_retry":
            self.emit({"k": "note", "t": tr("Unstable network, trying again"), "level": "retry"})
        elif x == "thinking_tokens":
            self.emit({"k": "think", "text": ""})
        elif x not in self.KNOWN:
            self.unknown[f"system/{x}"] += 1

    def assistant(self, d):
        if d.get("parent_tool_use_id"):
            return  # What helpers say and do is read from the session records, see sessions.Helper
        for c in (d.get("message") or {}).get("content") or []:
            if c.get("type") == "text" and (c.get("text") or "").strip():
                self.emit({"k": "message", "text": c["text"]})
            elif c.get("type") == "tool_use":
                n, i = c.get("name") or "", c.get("input") or {}
                if n == "TodoWrite":
                    self.emit({"k": "plan", "items": [(x.get("content"), x.get("status")) for x in i.get("todos") or []]})
                elif n not in ("AskUserQuestion", "ExitPlanMode"):
                    k, text, f = describe(n, i)
                    self.emit({"k": "tool", "id": c.get("id"), "kind": k, "t": text, "file": f, "cmd": hide(str(i.get("command") or ""))[:600]})

    def answered(self, r):
        id, x = str(r.get("request_id") or ""), r.get("response") or {}
        if id == "init" and r.get("subtype") == "success":
            a = x.get("account") or {}
            names = [c.get("name") for c in x.get("commands") or []]
            self.can(steer=True, images=True, compact="compact" in names, review=True, account=str(a.get("subscriptionType") or ""),
                     models=[{"id": m["value"], "label": m.get("displayName") or m["value"], "desc": m.get("description") or "", "efforts": m.get("supportedEffortLevels") or []} for m in x.get("models") or [] if m.get("value") != "default"],
                     commands=[{"name": c["name"], "desc": clip(c.get("description"), 90)} for c in x.get("commands") or [] if c.get("name") and not c["name"].startswith("__")])
        elif id == "init":
            self.emit({"k": "turn", "state": "fail", "error": hide(clip(r.get("error"), 300))})
        elif id.startswith("get_context_usage") and x.get("maxTokens"):
            self.emit({"k": "usage", "used": x.get("totalTokens") or 0, "size": x["maxTokens"]})

    def control(self, id, r):
        if r.get("subtype") != "can_use_tool":
            self.send({"type": "control_response", "response": {"subtype": "error", "request_id": id, "error": tr("The office does not support this request")}})
            return
        n, i, sug = r.get("tool_name") or "", r.get("input") or {}, r.get("permission_suggestions") or []
        who = tr("Helper: ") if r.get("agent_id") else ""
        raw = {"input": i, "suggest": sug, "tool": n}
        if n == "AskUserQuestion":
            qs = [{"q": q.get("question", ""), "multi": bool(q.get("multiSelect")), "options": [{"t": o.get("label", ""), "d": o.get("description", "")} for o in q.get("options") or []]} for q in i.get("questions") or []]
            self.ask(id, "question", qs[0]["q"] if qs else tr("Has a question"), "", qs, False, **raw)
        elif n == "ExitPlanMode":
            self.ask(id, "plan", tr("The plan is ready. Shall I start?"), str(i.get("plan") or ""), None, False, **raw)
        else:
            _, text, f = describe(n, i)
            detail = i.get("command") or f or json.dumps(i, ensure_ascii=False)[:1500]
            raw["diff"] = unified(i.get("old_string"), i.get("new_string")) if n == "Edit" else unified("", i.get("content")) if n == "Write" else ""
            self.ask(id, "approve", who + {"Bash": tr("Wants to run a command"), "WebFetch": tr("Wants to open a web page"), "WebSearch": tr("Wants to search the web")}.get(n, tr("Wants to change a file") if f else tr("Wants to: {0}", text)), str(detail), None, True, **raw)

    def reply(self, a, choice, text, answers):
        if choice == "deny":
            out = {"behavior": "deny", "message": text or tr("The owner said no. Try another way, or explain why this is needed.")}
        else:
            out = {"behavior": "allow", "updatedInput": {**a["input"], "answers": answers} if a["tool"] == "AskUserQuestion" else a["input"]}
            if choice == "session":  # Only valid for this session, never written to a settings file
                out["updatedPermissions"] = [{**s, "destination": "session"} for s in a["suggest"]]
        self.send({"type": "control_response", "response": {"subtype": "success", "request_id": a["id"], "response": out}})


# ---------------------------------------------------------------- Shared JSON-RPC parts

class Rpc(Driver):
    def hello(self):
        self.n, self.calls, self.ready, self.queue = 0, {}, False, []
        self.pics: dict = {}
        self.boot()

    def boot(self): ...

    def call(self, method, params, then=None):
        with self.lock:
            self.n += 1
            self.calls[self.n] = (method, then)
            self.send({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params})

    def tell(self, method, params=None):
        self.send({"jsonrpc": "2.0", "method": method, **({"params": params} if params is not None else {})})

    def give(self, id, result=None, error=None):
        self.send({"jsonrpc": "2.0", "id": id, **({"error": error} if error else {"result": result})})

    def on(self, d):
        if "method" in d and "id" in d:
            self.request(d["id"], d["method"], d.get("params") or {})
        elif "method" in d:
            self.notice(d["method"], d.get("params") or {})
        elif "id" in d:
            method, then = self.calls.pop(d["id"], ("", None))
            if d.get("error"):
                self.failed(method, d["error"])
            elif then:
                then(d.get("result") or {})

    def failed(self, method, e):
        msg = str(e.get("message") or e) if isinstance(e, dict) else str(e)
        if isinstance(e, dict) and e.get("code") == -32000 or re.search(r"auth|login|sign in", msg, re.I):
            msg = tr("{0} is not signed in. Sign in once first.", self.cfg['label'])
        self.emit({"k": "turn", "state": "limit" if LIMIT.search(msg) else "fail", "error": hide(clip(msg, 300))})

    def go(self):
        """Messages sent before the connection is up are kept and sent once it is."""
        self.ready = True
        q, self.queue = self.queue, []
        for t in q:
            self.prompt(*t)

    def say(self, text, images=()):
        self.emit({"k": "turn", "state": "run"})
        if self.ready:
            self.prompt(text, images)
        else:
            self.queue.append((text, images))

    def prompt(self, text, images=()): raise NotImplementedError
    def request(self, id, m, p): raise NotImplementedError
    def notice(self, m, p): ...


# ---------------------------------------------------------------- Codex (app-server)

class Codex(Rpc):
    POLICY = {"plan": ("never", "read-only"), "ask": ("untrusted", "workspace-write"), "edit": ("on-request", "workspace-write"), "auto": ("on-request", "workspace-write")}
    QUIET = re.compile(r"^(mcpServer|remoteControl|account|skills|thread|turn|fs|app|windows|hook|rawResponseItem|model/verification|item/(started|completed|reasoning|plan|autoApprovalReview|mcpToolCall|fileChange|commandExecution))")

    def argv(self, b): return [b, "app-server"]

    def boot(self):
        self.turn_id, self.tid, self.items, self.kids = None, None, {}, set()
        self.call("initialize", {"clientInfo": {"name": "holon-office", "title": "Holon", "version": "1"}, "capabilities": {"experimentalApi": True}}, self.opened)

    def opened(self, _):
        self.tell("initialized")
        self.can(steer=True, images=True, compact=True, review=True)
        self.call("model/list", {}, lambda r: self.can(models=[{"id": m["id"], "label": m.get("displayName") or m["id"], "desc": m.get("description") or "", "default": bool(m.get("isDefault")),
                                                               "efforts": [e.get("reasoningEffort") for e in m.get("supportedReasoningEfforts") or []]} for m in r.get("data") or [] if not m.get("hidden")]))
        self.call("account/read", {}, self.account)
        if self.checking:
            return
        pol, box = self.POLICY[self.cfg["mode"]]
        p = {"cwd": self.cwd, "approvalPolicy": pol, "sandbox": box, "approvalsReviewer": "auto_review" if self.cfg["mode"] == "auto" else "user"}
        if self.cfg.get("model"):
            p["model"] = self.cfg["model"]
        self.call("thread/resume" if self.session else "thread/start", {**p, **({"threadId": self.session, "excludeTurns": True} if self.session else {})}, self.threaded)

    def account(self, r):
        a = r.get("account") or {}
        self.can(account=str(a.get("planType") or a.get("type") or ""), login=bool(a) or not r.get("requiresOpenaiAuth"))

    def failed(self, method, e):
        if method in ("model/list", "account/read", "turn/interrupt"):
            return
        if method == "turn/steer":  # It finished at exactly this moment
            self.emit({"k": "back", "text": self.steering})
            return
        super().failed(method, e)

    def threaded(self, r):
        self.tid = r["thread"]["id"]
        self.emit({"k": "session", "id": self.tid, "path": r["thread"].get("path") or ""})
        self.go()

    @staticmethod
    def _input(text, images):
        return [{"type": "text", "text": text}, *({"type": "localImage", "path": f} for f in images or ())]

    def prompt(self, text, images=()):
        p = {"threadId": self.tid, "input": self._input(text, images), "summary": "auto"}
        if self.cfg.get("effort"):
            p["effort"] = self.cfg["effort"]
        self.call("turn/start", p)

    steering = ""

    def steer(self, text, images=()):
        if not self.turn_id:
            self.emit({"k": "back", "text": text})
            return
        self.steering = text
        self.call("turn/steer", {"threadId": self.tid, "expectedTurnId": self.turn_id, "input": self._input(text, images)})

    def compact(self):
        self.emit({"k": "turn", "state": "run"})
        self.call("thread/compact/start", {"threadId": self.tid})

    def review(self):
        self.emit({"k": "turn", "state": "run"})
        self.call("review/start", {"threadId": self.tid, "target": {"type": "uncommittedChanges"}, "delivery": "inline"})

    def interrupt(self):
        if self.turn_id:
            self.call("turn/interrupt", {"threadId": self.tid, "turnId": self.turn_id})

    def notice(self, m, p):
        if p.get("threadId") and self.tid and p["threadId"] != self.tid:
            return  # A helper's own session is read from the session records
        i = p.get("item") or {}
        if m == "turn/started":
            self.turn_id = (p.get("turn") or {}).get("id")
        elif m == "item/agentMessage/delta":
            self.emit({"k": "delta", "id": p.get("itemId"), "text": p.get("delta") or ""})
        elif m == "item/reasoning/summaryTextDelta":
            self.emit({"k": "think", "text": p.get("delta") or ""})
        elif m == "item/reasoning/summaryPartAdded":
            self.emit({"k": "think", "text": "\n\n"})
        elif m == "item/commandExecution/outputDelta":
            self.emit({"k": "out", "id": p.get("itemId"), "text": hide(p.get("delta") or "")})
        elif m == "turn/plan/updated":
            self.emit({"k": "plan", "items": [(x.get("step"), {"inProgress": "in_progress"}.get(x.get("status"), x.get("status"))) for x in p.get("plan") or []]})
        elif m == "thread/tokenUsage/updated":
            u = p.get("tokenUsage") or {}
            if u.get("modelContextWindow"):
                self.emit({"k": "usage", "used": (u.get("last") or {}).get("totalTokens") or 0, "size": u["modelContextWindow"]})
        elif m == "model/rerouted":
            self.emit({"k": "note", "t": tr("{0} takes over", p.get('toModel')), "level": "model"})
        elif m == "error":
            if p.get("willRetry"):
                self.emit({"k": "note", "t": tr("Unstable network, trying again"), "level": "retry"})
        elif m in ("warning", "configWarning", "deprecationNotice"):
            self.emit({"k": "note", "t": hide(clip(p.get("message") or p.get("summary"), 160)), "level": "warn"})
        elif m == "item/started":
            self.item(i)
        elif m == "item/completed":
            self.item_end(i)
        elif m == "serverRequest/resolved":
            if self.asks.pop(str(p.get("requestId")), None):
                self.emit({"k": "ask_end", "id": str(p.get("requestId")), "choice": "gone"})
        elif m == "turn/completed":
            self.turn_id, t = None, p.get("turn") or {}
            msg = str((t.get("error") or {}).get("message") or "")
            st = {"completed": "done", "interrupted": "stop"}.get(t.get("status"), "limit" if LIMIT.search(msg) else "fail")
            if st != "done":
                self.drop_asks()
            self.items.clear()
            self.emit({"k": "turn", "state": st, "error": hide(clip(msg, 300)) if st in ("fail", "limit") else ""})
        elif not self.QUIET.match(m):
            self.unknown[m] += 1

    @staticmethod
    def _diff(i) -> str:
        return "\n".join(c.get("diff") or "" for c in i.get("changes") or [])

    def item(self, i):
        t, id = i.get("type"), i.get("id")
        self.items[id] = i
        put = lambda k, s, f="", **m: self.emit({"k": "tool", "id": id, "kind": k, "t": s, "file": f, **m})  # noqa: E731
        if t == "commandExecution":
            a = (i.get("commandActions") or [{}])[0]
            if a.get("type") == "read":
                put("read", tr("Read ") + str(a.get("name") or tr("a file")))
            elif a.get("type") in ("search", "listFiles"):
                put("find", tr("Search for ") + str(a.get("query") or tr("a file")))
            else:
                put(*command(i.get("command") or ""), cmd=hide(str(i.get("command") or ""))[:600])
        elif t == "fileChange":
            fs = [c.get("path") or "" for c in i.get("changes") or []]
            put("type", tr("Edit ") + tr(", ").join(os.path.basename(f) for f in fs[:2]) + (tr(", {0} files in all", len(fs)) if len(fs) > 2 else ""), fs[0] if fs else "", files=fs)
        elif t == "webSearch":
            put("web", tr("Search the web for ") + str(i.get("query") or ""))
        elif t == "mcpToolCall":
            k, s, _ = describe(f"mcp__{i.get('server')}__{i.get('tool')}", {})
            put(k, s)
        elif t == "dynamicToolCall":
            put("run", tr("Use ") + str(i.get("tool")))
        elif t == "imageGeneration":
            put("draw", tr("Draw a picture"))
        elif t == "imageView":
            put("look", tr("Look at ") + os.path.basename(str(i.get("path") or "")))
        elif t == "subAgentActivity":
            if i.get("kind") == "started":
                put("say", tr("Send a helper: ") + str(i.get("agentPath") or "").split("/")[-1].replace("_", " "))
        elif t == "collabAgentToolCall":
            put(*{"wait": ("wait", tr("Wait for helpers")), "closeAgent": ("wait", tr("Dismiss a helper"))}.get(i.get("tool"), ("say", tr("Talk to a helper"))))
        elif t == "sleep":
            put("wait", tr("Wait a moment"))
        elif t == "contextCompaction":
            put("pack", tr("Tidy up memory"))
        elif t == "enteredReviewMode":
            put("read", tr("Review changes"))
        elif t == "reasoning":
            self.emit({"k": "think", "text": ""})
        elif t not in ("agentMessage", "userMessage", "plan", "exitedReviewMode", "hookPrompt", "functionCallOutput"):
            self.unknown[f"item/{t}"] += 1

    def item_end(self, i):
        t = i.get("type")
        self.items.pop(i.get("id"), None)
        if t in ("agentMessage", "plan"):
            self.emit({"k": "message", "text": i.get("text") or ""})
        elif t == "exitedReviewMode":
            self.emit({"k": "message", "text": i.get("review") or ""})
        elif t not in ("userMessage", "reasoning", "hookPrompt", "functionCallOutput"):
            self.emit({"k": "tool_end", "id": i.get("id"), "err": i.get("status") in ("failed", "declined") or i.get("exitCode") not in (0, None), "out": tail(i.get("aggregatedOutput")),
                       "diff": hide(self._diff(i))[:DIFF] if t == "fileChange" else "", "image": i.get("savedPath") or "", "ms": i.get("durationMs")})

    def request(self, id, m, p):
        key, who = str(id), tr("Helper: ") if p.get("threadId") not in (None, self.tid) else ""
        if m == "item/commandExecution/requestApproval":
            self.ask(key, "approve", who + tr("Wants to run a command"), "\n".join(x for x in (p.get("command"), p.get("reason")) if x), None, True, rid=id, how="decision")
        elif m == "item/fileChange/requestApproval":
            i = self.items.get(p.get("itemId")) or {}
            fs = "\n".join(os.path.relpath(c.get("path") or "", self.cwd) for c in i.get("changes") or [])
            self.ask(key, "approve", who + tr("Wants to change files"), "\n".join(x for x in (fs, p.get("reason") or p.get("grantRoot")) if x), None, True, diff=self._diff(i), rid=id, how="decision")
        elif m == "item/permissions/requestApproval":
            self.ask(key, "approve", tr("Wants more permissions"), "\n".join(x for x in (p.get("reason"), json.dumps(p.get("permissions") or {}, ensure_ascii=False)) if x), None, True, rid=id, how="perm", want=p.get("permissions") or {})
        elif m == "item/tool/requestUserInput":
            qs = [{"id": q["id"], "q": q.get("question", ""), "multi": False, "options": [{"t": o.get("label", ""), "d": o.get("description", "")} for o in q.get("options") or []]} for q in p.get("questions") or []]
            self.ask(key, "question", qs[0]["q"] if qs else tr("Has a question"), "", qs, False, rid=id, how="input", qs=qs)
        elif m == "mcpServer/elicitation/request" and not ((p.get("requestedSchema") or {}).get("required")):
            self.ask(key, "approve", tr("{0} wants to confirm something", p.get('serverName')), p.get("message") or "", None, False, rid=id, how="elicit")
        elif m == "mcpServer/elicitation/request":
            self.give(id, {"action": "decline"})
        else:
            self.give(id, error={"code": -32601, "message": tr("The office does not support this request")})

    def reply(self, a, choice, text, answers):
        yes = choice != "deny"
        if a["how"] == "decision":
            out = {"decision": {"allow": "accept", "session": "acceptForSession"}.get(choice, "decline")}
        elif a["how"] == "perm":
            out = {"permissions": a["want"] if yes else {}, "scope": "session" if choice == "session" else "turn"}
        elif a["how"] == "input":
            out = {"answers": {q["id"]: {"answers": [x for x in [answers.get(q["q"]) or text] if x]} for q in a["qs"]}}
        else:
            out = {"action": "accept" if yes else "decline", **({"content": {}} if yes else {})}
        self.give(a["rid"], out)


# ---------------------------------------------------------------- ACP: Antigravity, and any agent that speaks this protocol

class Acp(Rpc):
    KIND = {"read": "read", "edit": "type", "delete": "type", "move": "type", "search": "find", "execute": "run", "think": "think", "fetch": "web"}
    WANT = {"plan": ("plan", "read-only"), "ask": ("default", "ask"), "edit": ("accept-edits", "acceptEdits", "auto-edit", "autoEdit"), "auto": ("auto", "yolo")}

    def argv(self, b):
        if self.cfg["kind"] == "agy":
            return [b, "acp"]
        return [b, *shlex.split(self.cfg["command"])[1:]]

    def boot(self):
        self.muted, self.buf, self.names, self.native, self.modes, self.outs = False, "", {}, False, [], {}
        self.call("initialize", {"protocolVersion": 1, "clientCapabilities": {"fs": {"readTextFile": False, "writeTextFile": False}, "terminal": False}, "clientInfo": {"name": "holon-office", "version": "1"}}, self.opened)

    def opened(self, r):
        cap, p = r.get("agentCapabilities") or {}, {"cwd": self.cwd, "mcpServers": []}
        self.can(images=bool((cap.get("promptCapabilities") or {}).get("image")), version=str((r.get("agentInfo") or {}).get("version") or ""), review=True)
        if self.checking:
            return
        if self.session and (cap.get("sessionCapabilities") or {}).get("resume") is not None:
            self.call("session/resume", {**p, "sessionId": self.session}, self.made)
        elif self.session and cap.get("loadSession"):  # load replays the old conversation; do not record it twice
            self.muted = True
            self.call("session/load", {**p, "sessionId": self.session}, self.made)
        else:
            self.session = None
            self.call("session/new", p, self.made)

    def made(self, r):
        self.muted = False
        self.session = r.get("sessionId") or self.session
        self.emit({"k": "session", "id": self.session})
        self.modes = [m.get("id") for m in (r.get("modes") or {}).get("availableModes") or []]
        self.now_mode = (r.get("modes") or {}).get("currentModeId")
        ms = (r.get("models") or {}).get("availableModels") or []
        opt = next((o for o in r.get("configOptions") or [] if o.get("category") == "model"), None)
        if ms or opt:
            self.can(models=[{"id": m["modelId"], "label": m.get("name") or m["modelId"], "desc": "", "efforts": []} for m in ms] or
                     [{"id": o["value"], "label": o.get("name") or o["value"], "desc": "", "efforts": []} for o in opt.get("options") or [] if "value" in o])
        self.set_mode(self.cfg["mode"])
        if self.cfg.get("model"):
            if ms:
                self.call("session/set_model", {"sessionId": self.session, "modelId": self.cfg["model"]})
            elif opt:
                self.call("session/set_config_option", {"sessionId": self.session, "configId": opt["id"], "value": self.cfg["model"]})
        self.go()

    def set_mode(self, mode):
        self.cfg["mode"] = mode
        want = next((m for m in self.WANT[mode] if m in self.modes), None)
        self.native = bool(want)
        if want and want != self.now_mode:
            self.now_mode = want
            self.call("session/set_mode", {"sessionId": self.session, "modeId": want})
        return True

    def failed(self, method, e):
        if method == "session/set_mode":  # Not supported: the office applies the same rules itself
            self.native = False
            return
        if method in ("session/set_model", "session/set_config_option"):
            self.emit({"k": "note", "t": tr("The chosen model is not available, using its default for now"), "level": "warn"})
            return
        super().failed(method, e)

    def prompt(self, text, images=()):
        self.call("session/prompt", {"sessionId": self.session, "prompt": [{"type": "text", "text": text}, *({"type": "image", "mimeType": mimetypes.guess_type(f)[0] or "image/png", "data": base64.b64encode(Path(f).read_bytes()).decode()} for f in images or ())]}, self.finished)

    def flush(self):
        t, self.buf = self.buf.strip(), ""
        if t:
            self.emit({"k": "message", "text": t})

    def finished(self, r):
        self.flush()
        why = r.get("stopReason")
        if why == "cancelled":
            self.drop_asks()
        self.emit({"k": "turn", "state": "stop" if why == "cancelled" else "done", "error": tr("It declined this request.") if why == "refusal" else tr("This turn reached its length limit. Say \"continue\" and it carries on.") if why in ("max_tokens", "max_turn_requests") else ""})

    def interrupt(self):
        for a in list(self.asks.values()):
            self.give(a["rid"], {"outcome": {"outcome": "cancelled"}})
        self.drop_asks()
        self.tell("session/cancel", {"sessionId": self.session})

    def notice(self, m, p):
        u = p.get("update") or {}
        k = u.get("sessionUpdate")
        if m != "session/update":
            if not m.startswith(("_", "$/")):
                self.unknown[m] += 1
            return
        if k == "available_commands_update":
            names = [c.get("name") for c in u.get("availableCommands") or []]
            self.can(commands=[{"name": c["name"], "desc": clip(c.get("description"), 90)} for c in u.get("availableCommands") or [] if c.get("name")], compact="compact" in names)
            return
        if self.muted or (p.get("sessionId") and self.session and p["sessionId"] != self.session):
            return
        if k == "agent_message_chunk":
            t = (u.get("content") or {}).get("text") or ""
            self.buf += t
            self.emit({"k": "delta", "id": f"m{len(self.names)}", "text": t})
        elif k == "agent_thought_chunk":
            self.emit({"k": "think", "text": (u.get("content") or {}).get("text") or ""})
        elif k in ("tool_call", "tool_call_update"):
            self.tool(u)
        elif k == "plan":
            self.emit({"k": "plan", "items": [(x.get("content"), x.get("status")) for x in u.get("entries") or []]})
        elif k == "session_info_update":
            if u.get("title"):
                self.emit({"k": "title", "t": u["title"]})
        elif k == "usage_update":
            if u.get("size"):
                self.emit({"k": "usage", "used": u.get("used") or 0, "size": u["size"]})
        elif k == "notice":
            self.emit({"k": "note", "t": hide(clip(u.get("message") or u.get("text"), 160)), "level": "warn"})
        elif k == "current_mode_update":
            self.now_mode = u.get("currentModeId") or u.get("modeId")
        elif k not in ("user_message_chunk", "config_option_update"):
            self.unknown[f"update/{k}"] += 1

    def tool(self, u):
        id, st, name = str(u.get("toolCallId")), u.get("status"), u.get("name") or ""
        raw = u.get("rawInput") if isinstance(u.get("rawInput"), dict) else {}
        if name == "update_steps":
            if id not in self.names:
                self.names[id] = "plan"
                self.emit({"k": "plan", "items": steps(raw.get("steps"))})
            return
        loc = ((u.get("locations") or [{}])[0] or {}).get("path") or ""
        if id not in self.names and (u.get("title") or u.get("kind")):
            self.flush()
            if name and self.cfg["kind"] == "agy":
                kind, title, f = describe_agy(name, raw)
            else:
                kind, title, f = self.KIND.get(u.get("kind"), "run"), str(u.get("title") or ""), ""
                if u.get("kind") == "execute":
                    kind, short = command(str(raw.get("command") or title))
                    title = short if len(title) > 50 or "\n" in title else title
                elif loc and kind in ("type", "read"):
                    title = (tr("Edit ") if kind == "type" else tr("Read ")) + os.path.basename(loc)
                    f = loc if kind == "type" else ""
            self.names[id] = kind
            self.emit({"k": "tool", "id": id, "kind": kind, "t": title, "file": f, "cmd": hide(str(raw.get("CommandLine") or raw.get("command") or ""))[:600]})
        texts, diffs = [], []
        for c in u.get("content") or []:
            if c.get("type") == "diff":
                diffs.append(unified(c.get("oldText"), c.get("newText")))
            elif c.get("type") == "content" and (c.get("content") or {}).get("type") == "text":
                texts.append(c["content"].get("text") or "")
        out = "\n".join(texts)
        if st in ("completed", "failed"):
            if self.names.get(id) in ("read", "find") and st == "completed":
                out = ""  # No need to show what was read
            self.emit({"k": "tool_end", "id": id, "err": st == "failed" or bool(re.search(r"exited with code [1-9]", out)), "out": tail(out), "diff": hide("\n".join(diffs))[:DIFF]})
        elif out and out != self.outs.get(id):
            old, self.outs[id] = self.outs.get(id, ""), out
            self.emit({"k": "out", "id": id, "text": hide(out[len(old):] if out.startswith(old) else out)})

    def request(self, id, m, p):
        if m != "session/request_permission":
            self.give(id, error={"code": -32601, "message": tr("The office does not support this request")})
            return
        c, opts = p.get("toolCall") or {}, p.get("options") or []
        kind = c.get("kind")
        a = {"rid": id, "opts": opts}
        if not self.native:  # It has no matching mode, so the office applies the same rules on its behalf
            mode = self.cfg["mode"]
            if mode == "plan" and kind not in ("read", "search", "think", "fetch"):
                return self.reply(a, "deny", "", {})
            if (mode == "edit" and kind in ("read", "search", "edit", "think")) or (mode == "auto" and kind != "delete"):
                return self.reply(a, "allow", "", {})
        raw = c.get("rawInput") or {}
        detail = raw.get("CommandLine") or raw.get("command") or next((raw[k] for k in ("TargetFile", "AbsolutePath", "Path", "file_path", "path", "Url", "url") if raw.get(k)), "") or (((c.get("locations") or [{}])[0] or {}).get("path")) or c.get("title") or json.dumps(raw, ensure_ascii=False)[:1500]
        a["diff"] = next((unified(x.get("oldText"), x.get("newText")) for x in c.get("content") or [] if x.get("type") == "diff"), "") or (unified(str(raw.get("Target") or ""), str(raw.get("Replacement") or "")) if raw.get("Replacement") else "")
        self.ask(str(id), "approve", {"execute": tr("Wants to run a command"), "edit": tr("Wants to change a file"), "delete": tr("Wants to delete a file"), "fetch": tr("Wants to open a web page")}.get(kind, tr("Wants to do something")), str(detail), None, any(o.get("kind") == "allow_always" for o in opts), **a)

    def reply(self, a, choice, text, answers):
        want = {"allow": ("allow_once", "allow_always"), "session": ("allow_always", "allow_once"), "deny": ("reject_once", "reject_always")}[choice]
        o = next((o for w in want for o in a["opts"] if o.get("kind") == w), None)
        self.give(a["rid"], {"outcome": {"outcome": "selected", "optionId": o["optionId"]} if o else {"outcome": "cancelled"}})


KINDS = {"claude": Claude, "codex": Codex, "agy": Acp, "acp": Acp}
