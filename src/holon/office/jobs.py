"""Work handed out from the office.

One Job is one session: say, queue, stop, approve, answer.
Each session keeps its own record under talks/ in the data directory, so it can be read and continued after a restart.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from pathlib import Path

from ..i18n import tr
from .config import MODES, Config
from .drivers import KINDS, Driver
from .sessions import DAY, DIFF, KEEP_DAYS, OUT, Session, clip, transcript

IDLE = 600  # Close the process of a session after this long without work; the next message reopens the same session


class JobError(Exception):
    pass


class Job:
    def __init__(self, family: str, cwd: str, sid: str | None, seat: str = "", mode: str = ""):
        self.id = uuid.uuid4().hex[:12]
        self.family, self.cwd, self.seat, self.mode = family, cwd, seat, mode
        self.sid = sid
        self.s = Session(family, sid or self.id, "", cwd, start=time.time())
        self.driver: Driver | None = None
        self.queue: list[dict] = []
        self.asks: dict[str, dict] = {}
        self.live, self.think = {"id": "", "text": ""}, ""
        self.model, self.effort, self.note, self.caps = "", "", None, {}
        self.kids = 0  # How many helpers are still busy, filled in by World from the records. When the turn ends before its helpers do, the program must stay open
        self.steps: dict[str, dict] = {}
        self.talk: list[dict] = []
        self.error, self.used, self.logpath = "", time.time(), ""

    @property
    def busy(self) -> bool:
        return self.driver is not None and self.s.turn == "run"

    def view(self) -> dict:
        return {"id": self.id, "sid": self.sid or self.id, "busy": self.busy, "on": self.driver is not None, "mode": self.mode, "model": self.model, "effort": self.effort, "queue": [q["text"] for q in self.queue], "asks": list(self.asks.values()),
                "live": self.live["text"], "think": self.think[-600:], "error": self.error, "note": self.note, "can": {k: bool(self.caps.get(k)) for k in ("steer", "images", "compact", "review")}}


class Jobs:
    def __init__(self, cfg: Config, publish=lambda kind, data: None, home: Path | None = None):
        self.cfg, self.publish = cfg, publish
        self.dir = (home or cfg.home) / "talks"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.items: dict[str, Job] = {}
        self.stopping = False
        self._load()

    # ---- Lookup

    def by_sid(self, family: str, sid: str) -> Job | None:
        return next((j for j in self.items.values() if j.family == family and sid in (j.sid, j.id)), None)

    def get(self, id: str) -> Job:
        j = self.items.get(id)
        if not j:
            raise JobError(tr("The office does not hold this conversation."))
        return j

    def busy(self) -> list[Job]:
        return [j for j in self.items.values() if j.busy]

    # ---- Talking

    def say(self, project: str, family: str, text: str, sid: str | None = None, seat: str = "", mode: str = "", model: str | None = None, effort: str | None = None, images: list[str] = (), when: str = "now", logpath: str = "") -> Job:
        """when: while it is busy, "now" steers (it sees this at the next step), "after" waits for the turn to end."""
        text = (text or "").strip()
        if not text:
            raise JobError(tr("Say something first."))
        if len(text) > 60_000:
            raise JobError(tr("Too long. Save it as a file and ask the agent to read it."))
        c = self.cfg.get()
        a = c["agents"].get(family)
        if not a or not a["on"]:
            raise JobError(tr("This agent is switched off. Turn it on in the settings."))
        if not os.path.isdir(project):
            raise JobError(tr("The project folder was not found. Is an external drive unplugged?"))
        mode, images = mode if mode in MODES else "", list(images or [])[:8]
        with self.lock:
            j = self.by_sid(family, sid) if sid else None
            if j and j.busy:
                if when == "now" and j.caps.get("steer") and not j.asks:
                    self._note(j, "you", text, images)
                    j.driver.steer(text, images)
                else:
                    j.queue.append({"text": text, "images": images})
                self._changed(j)
                return j
            if len(self.busy()) >= c["limit"]:
                raise JobError(tr("{0} people are already busy. Wait for one to finish, or raise the limit in the settings.", c['limit']))
            if not j:
                j = Job(family, project, sid, seat, mode or a["mode"])
                j.s.title = "" if sid else clip(text, 40)
                j.logpath, j.model, j.effort = logpath, a["model"] if model is None else model, a["effort"] if effort is None else effort
                self.items[j.id] = j
                self._write(j, {"k": "meta", "family": family, "sid": sid, "cwd": project, "seat": seat, "mode": j.mode, "title": j.s.title, "start": j.s.start, "model": j.model, "effort": j.effort})
            self._tune(j, mode, None if j.kids else model, None if j.kids else effort)
            self._send(j, a, text, images)
            return j

    def _tune(self, j: Job, mode: str = "", model: str | None = None, effort: str | None = None) -> None:
        """Changes mode or model. None leaves it alone, an empty string goes back to the default. Done on the spot when possible; otherwise the process is closed and the same session reopens with the next message."""
        if mode and mode != j.mode:
            j.mode = mode
            if j.driver and not j.driver.set_mode(mode):
                self._drop(j)
        new = model is not None and model != j.model
        if new or (effort is not None and effort != j.effort):
            j.model, j.effort = model if new else j.model, effort or ""
            self._drop(j)

    def tune(self, id: str, mode: str = "", model: str | None = None, effort: str | None = None) -> None:
        with self.lock:
            j = self.get(id)
            if (j.busy or j.kids) and (model is not None or effort is not None):
                raise JobError(tr("It is busy. Change this after the current turn."))
            self._tune(j, mode if mode in MODES else "", model, effort)
            self._write(j, {"k": "tune", "mode": j.mode, "model": j.model, "effort": j.effort})
            self._changed(j)

    def do(self, id: str, what: str) -> None:
        """Compact the memory, review the changes: two fixed actions every vendor has."""
        if what not in ("compact", "review"):
            raise JobError(tr("Unknown action."))
        with self.lock:
            j, c = self.get(id), self.cfg.get()
            if j.busy:
                raise JobError(tr("It is busy. Wait for the current turn to finish."))
            if len(self.busy()) >= c["limit"]:
                raise JobError(tr("{0} people are already busy.", c['limit']))
            self._send(j, c["agents"][j.family], {"compact": tr("Tidy up memory"), "review": tr("Review uncommitted changes")}[what], what=what)

    def _open(self, j: Job, a: dict) -> None:
        if j.driver:
            return
        d = KINDS[a["kind"]]({**a, "mode": j.mode or a["mode"], "model": j.model, "effort": j.effort}, j.cwd, lambda e: None)
        d.emit = lambda e, d=d: self._on(j, d, e)  # Say which process sent it, so the tail of an old one does not affect the new one
        j.driver = d
        try:
            d.start(j.sid)
        except (OSError, ValueError) as e:
            j.driver, j.s.turn, j.error = None, "fail", str(e) if isinstance(e, FileNotFoundError) else tr("Could not start: {0}", e)
            self._changed(j)
            raise JobError(j.error) from e

    def _send(self, j: Job, a: dict, text: str, images=(), what: str = "") -> None:
        now = time.time()
        j.used, j.error, j.live, j.think, j.note = now, "", {"id": "", "text": ""}, "", None
        j.s.turn, j.s.since, j.s.last, j.s.steps, j.s.ask, j.s.told = "run", now, now, 0, None, clip(text, 200)
        self._note(j, "you", text, images)
        self._ask(j)
        self._open(j, a)
        try:
            if what:
                getattr(j.driver, what)()
            else:
                j.driver.say(text, images)
        except OSError as e:
            raise JobError(tr("The picture could not be read: {0}", e)) from e
        self._changed(j)

    def stop(self, id: str) -> None:
        with self.lock:
            j = self.get(id)
            j.queue.clear()
            if not j.busy:
                if j.driver and (j.kids or j.asks):  # Only background helpers left: closing the program stops them too
                    self._drop(j)
                    self._turn(j, "stop", "")
                return
            j.driver.interrupt()
            d = j.driver
        # Ask it politely to stop; after five seconds close the process
        def force():
            with self.lock:
                if j.driver is d and j.busy:
                    self._drop(j)
                    self._turn(j, "stop", "")
        threading.Timer(5, force).start()

    def decide(self, id: str, ask: str, choice: str, text: str = "", answers: dict | None = None) -> None:
        if choice not in ("allow", "session", "deny"):
            raise JobError(tr("Unknown choice."))
        with self.lock:
            j = self.get(id)
            answers = {str(k): str(v)[:4000] for k, v in (answers or {}).items()} if isinstance(answers, dict) else {}
            if not j.driver or not j.driver.decide(ask, choice, str(text or "")[:4000], answers):
                raise JobError(tr("This is no longer waiting for an answer."))

    # ---- Events from the drivers

    def _on(self, j: Job, d: Driver, e: dict) -> None:
        with self.lock:
            if j.driver is not d:
                return
            k, now, s = e["k"], time.time(), j.s
            if k == "caps":
                j.caps = e["caps"]
                return
            s.last = j.used = now
            say = lambda **x: self.publish("ev", {"job": j.id, "sid": j.sid or j.id, "k": k, **x})  # noqa: E731
            if k == "delta":
                if j.live["id"] != e["id"]:
                    j.live = {"id": e["id"], "text": ""}
                j.live["text"] = (j.live["text"] + e["text"])[-12000:]
                say(id=e["id"], text=e["text"])
                return
            if k == "think":
                j.think = (j.think + e["text"])[-4000:]
                say(text=e["text"])
                return
            if k == "out":
                a = j.steps.get(e["id"])
                if a is not None:
                    a["out"] = (a.get("out", "") + e["text"])[-OUT:]
                    say(id=e["id"], text=e["text"][-OUT:])
                return
            if k == "usage":
                s.ctx = (e["used"], e["size"])
                self._write(j, {"k": "usage", "used": e["used"], "size": e["size"]})
            elif k == "note":
                j.note = {"t": e["t"], "level": e["level"], "at": now}
                if e["level"] == "pack":
                    s.act(now, "pack", e["t"])
            elif k == "back":
                j.queue.insert(0, {"text": e["text"], "images": []})
                if not j.busy:
                    self._next(j)
                    return
            elif k == "session":
                if e["id"] and e["id"] != j.sid:
                    j.sid = s.sid = e["id"]
                    self._write(j, {"k": "sid", "sid": j.sid})
                j.logpath = e.get("path") or j.logpath
            elif k == "message":
                s.said, j.live, j.think = e["text"], {"id": "", "text": ""}, ""
                self._note(j, "it", e["text"])
                say(text=e["text"][:12000])
            elif k == "tool":
                j.think = ""
                s.act(now, e["kind"], e["t"], e["id"])
                s.pending[e["id"]] = (e["kind"], now)
                for f in e.get("files") or [e.get("file")]:
                    s.wrote(now, f)
                j.steps[e["id"]] = a = self._step(j, e["kind"], e["t"], e.get("cmd") or "")
                say(id=e["id"], a={x: v for x, v in a.items()})
            elif k == "tool_end":
                s.pending.pop(e["id"], None)
                if e.get("err"):
                    s.fail(e["id"])
                a = j.steps.pop(e["id"], None)
                if a is not None:
                    a.update({x: v for x, v in (("out", (e.get("out") or a.get("out") or "")[-OUT:]), ("diff", (e.get("diff") or "")[:DIFF]), ("err", bool(e.get("err"))), ("image", e.get("image") or "")) if v})
                    self._write(j, {"k": "act", "at": now, "file": s.files and next(reversed(s.files)) if a["k"] == "type" else "", **{("kind" if x == "k" else x): v for x, v in a.items()}})
                    say(id=e["id"], a=dict(a))
            elif k == "plan":
                s.todos(e["items"])
            elif k == "title":
                s.title = clip(e["t"], 60)
                self._write(j, {"k": "title", "t": s.title})
            elif k == "ask":
                j.asks[e["id"]] = {**{x: e.get(x) for x in ("id", "what", "title", "detail", "diff", "options", "session")}, "at": now}
                self._ask(j)
            elif k == "ask_end":
                a = j.asks.pop(e["id"], None)
                if a and e.get("choice") in ("allow", "session", "deny"):
                    self._write(j, {"k": "act", "kind": "ask", "at": now, "t": self._step(j, "ask", (tr("You said no: ") if e["choice"] == "deny" else tr("You agreed: ") if a["what"] != "question" else tr("You answered: ")) + clip(a["detail"] or a["title"], 60))["t"]})
                self._ask(j)
            elif k == "turn":
                if e["state"] != "run":
                    if j.busy:
                        self._turn(j, e["state"], e.get("error") or "")
                    return
                if s.turn != "run":  # Steering came too late, so it started another turn by itself
                    s.turn, s.since, j.error = "run", now, ""
            elif k == "exit":
                j.driver = None
                j.asks.clear()
                self._ask(j)
                if s.turn == "run":
                    self._turn(j, "stop" if self.stopping else "fail", e.get("error") or tr("Its program quit unexpectedly."))
                    return
            self._changed(j)

    def _ask(self, j: Job) -> None:
        a = next(iter(j.asks.values()), None)
        j.s.ask = {"id": a["id"], "q": a["title"] if a["what"] == "question" else a["title"] + (tr(": ") + clip(a["detail"], 60) if a["detail"] and a["what"] == "approve" else ""),
                   "options": [o["t"] for o in (a["options"][0]["options"] if a["options"] else [])]} if a else None

    def _turn(self, j: Job, state: str, error: str) -> None:
        j.s.turn, j.s.pending, j.error, j.live, j.think, j.steps = state, {}, error, {"id": "", "text": ""}, "", {}
        # The turn is done, but background helpers may still wait for approval; keep those requests
        j.asks = {k: v for k, v in j.asks.items() if state == "done" and j.driver and k in j.driver.asks}
        self._ask(j)
        self._write(j, {"k": "turn", "state": state, "error": error, "at": time.time()})
        self._changed(j)
        if state == "done":
            self._next(j)

    def _next(self, j: Job) -> None:
        a = self.cfg.get()["agents"].get(j.family)
        if j.queue and a and not self.stopping:
            q = j.queue.pop(0)
            try:
                self._send(j, a, q["text"], q["images"])
            except JobError:
                pass

    def _changed(self, j: Job) -> None:
        self.publish("job", {**j.view(), "family": j.family, "project": j.cwd, "turn": j.s.turn})

    # ---- Records

    def _note(self, j: Job, who: str, text: str, images=()) -> None:
        at = time.time()
        j.talk.append({"who": who, "t": text[:12000], "at": at, "acts": [], **({"images": list(images)} if images else {})})
        del j.talk[:-200]
        self._write(j, {"k": who, "t": text, "at": at, **({"images": list(images)} if images else {})})

    def _step(self, j: Job, kind: str, text: str, cmd: str = "") -> dict:
        if not j.talk or j.talk[-1]["who"] == "you":
            j.talk.append({"who": "it", "t": "", "at": time.time(), "acts": []})
        a = {"k": kind, "t": clip(text, 80), **({"cmd": cmd} if cmd else {})}
        j.talk[-1]["acts"].append(a)
        return a

    def _write(self, j: Job, e: dict) -> None:
        p = self.dir / f"{j.id}.jsonl"
        try:
            new = not p.exists()
            with open(p, "a", encoding="utf-8") as f:
                f.write(json.dumps(e, ensure_ascii=False) + "\n")
            if new:
                p.chmod(0o600)
        except OSError:
            pass

    def _load(self) -> None:
        for p in sorted(self.dir.glob("*.jsonl")):
            try:
                if time.time() - p.stat().st_mtime > KEEP_DAYS * DAY or not re.fullmatch(r"[0-9a-f]{12}", p.stem):
                    continue
                rows = [json.loads(x) for x in p.read_text("utf-8").splitlines() if x.strip()]
            except (OSError, ValueError):
                continue
            m = next((r for r in rows if r.get("k") == "meta"), None)
            if not m or not m.get("cwd"):
                continue
            j = Job(m["family"], m["cwd"], m.get("sid"), m.get("seat") or "", m.get("mode") or "")
            j.id, s = p.stem, j.s
            s.start, s.title, s.turn, j.model, j.effort = m.get("start") or 0, m.get("title") or "", "stop", m.get("model") or "", m.get("effort") or ""
            for r in rows:
                k, at = r.get("k"), r.get("at") or 0
                s.last = max(s.last, at)
                if k == "sid":
                    j.sid = r["sid"]
                elif k == "title":
                    s.title = r["t"]
                elif k == "usage":
                    s.ctx = (r["used"], r["size"])
                elif k == "tune":
                    j.mode, j.model, j.effort = r["mode"], r["model"], r["effort"]
                elif k in ("you", "it"):
                    j.talk.append({"who": k, "t": r["t"][:12000], "at": at, "acts": [], **({"images": r["images"]} if r.get("images") else {})})
                    if k == "it":
                        s.said = r["t"]
                    else:
                        s.told, s.turn, s.steps, s.since = clip(r["t"], 200), "stop", 0, at
                elif k == "act":
                    if not j.talk or j.talk[-1]["who"] == "you":
                        j.talk.append({"who": "it", "t": "", "at": at, "acts": []})
                    j.talk[-1]["acts"].append({"k": r["kind"], **{x: r[x] for x in ("t", "cmd", "out", "diff", "err", "image") if r.get(x)}})
                    if r["kind"] != "ask":
                        s.act(at, r["kind"], r["t"])
                        s.wrote(at, r.get("file"))
                elif k == "turn":
                    s.turn, j.error = r["state"], r.get("error") or ""
            s.sid = j.sid or j.id
            self.items[j.id] = j

    def history(self, j: Job) -> list[dict]:
        """The conversation held in the office. If the session began elsewhere, the earlier part is read from its own record."""
        if j.family in ("claude", "codex", "agy") and j.logpath and os.path.exists(j.logpath):
            full = transcript(j.family, j.logpath)
            if full and (not j.talk or full[-1]["at"] >= j.talk[-1]["at"] - 30):
                return full
        return j.talk[-40:]

    # ---- Cleaning up

    def _drop(self, j: Job) -> None:
        d, j.driver = j.driver, None
        j.asks.clear()
        if d:
            threading.Thread(target=d.close, daemon=True).start()

    def sweep(self) -> None:
        with self.lock:
            for j in self.items.values():
                if j.driver and not j.busy and not j.asks and not j.kids and time.time() - j.used > IDLE:
                    self._drop(j)

    def shutdown(self) -> None:
        with self.lock:
            self.stopping = True
            ds = [j.driver for j in self.items.values() if j.driver]
            for j in self.items.values():
                if j.busy:
                    self._turn(j, "stop", "")
                j.driver = None
        ts = [threading.Thread(target=d.close) for d in ds]
        for t in ts:
            t.start()
        for t in ts:
            t.join(8)
