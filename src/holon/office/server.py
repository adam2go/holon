"""The local web server of the office.

- Listens on 127.0.0.1 only; every request is checked for Host and Origin, and /api also needs a token, so other pages and other computers cannot use it.
- The token sits after the # in the address (never sent to any server); the page keeps it in its own local storage.
- One long connection pushes: state the whole office, job one person's state, ev details as they happen (words, command output).
- Nothing is scanned or asked while nobody is watching, so it costs almost nothing.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import logging
import logging.handlers
import os
import re
import secrets
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, Response, StreamingResponse
from starlette.routing import Route

from .. import __version__, i18n
from ..agents import connect
from ..i18n import tr
from ..ledger.store import Holon, HolonError
from . import autostart, editors
from .config import Config, ConfigError
from .drivers import hide
from .jobs import JobError, Jobs
from .paths import data_dir, read_json, write_json, write_text
from .quota import Quota
from .sessions import Watcher, transcript
from .upkeep import Upkeep
from .world import World

STATIC = Path(__file__).parent / "static"
PORT = 4320
HUMAN = "human (office)"  # Records are written under this name only when a person clicked a button on the page
log = logging.getLogger("holon.office")
CSP = ("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; "
       "manifest-src 'self'; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self' vscode-webview: vscode-file:")
IMAGES = {b"\x89PNG": ".png", b"\xff\xd8\xff": ".jpg", b"GIF8": ".gif", b"RIFF": ".webp"}
SECRETS = re.compile(r"(^|[/\\])(\.env[^/\\]*|\.netrc|\.npmrc|id_[a-z0-9]+|[^/]*\.(pem|key|p12|pfx|keychain))$", re.I)


def text_or_none(q: dict, k: str) -> str | None:
    return str(q[k]) if q.get(k) is not None else None


def app_version() -> str:
    return __version__


class Hub:
    """Pushes events from background threads to every open page."""

    def __init__(self):
        self.loop: asyncio.AbstractEventLoop | None = None
        self.clients: set[asyncio.Queue] = set()
        self.closing = False

    def send(self, kind: str, data) -> None:
        if self.loop and self.clients:
            body = f"event: {kind}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
            with contextlib.suppress(RuntimeError):
                self.loop.call_soon_threadsafe(self._put, body)

    def _put(self, body) -> None:
        for q in list(self.clients):
            if q.qsize() > 4000:  # This page cannot keep up: drop it, it reconnects and gets a fresh copy
                self.clients.discard(q)
                while not q.empty():
                    q.get_nowait()
                q.put_nowait(None)
            else:
                q.put_nowait(body)

    def close(self) -> None:
        self.closing = True
        for q in list(self.clients):
            q.put_nowait(None)


class Office:
    def __init__(self, home: Path | None = None, user_home: Path | None = None):
        self.home = home or data_dir()
        self.hub = Hub()
        self.cfg = Config(self.home)
        self.watch = Watcher(user_home)
        self.jobs = Jobs(self.cfg, self._job_event, self.home)
        self.quota = Quota(self.cfg, self.watch, self.poke)
        self.upkeep = Upkeep(self.cfg, lambda: (self.hub.send("agents", self.upkeep.view()), self.poke()))
        self.world = World(self.cfg, self.watch, self.jobs, self.quota)
        self.stop, self.wake = threading.Event(), threading.Event()
        self.lang = ""             # language of the browser, used while none is chosen in the settings
        self.seen = 0.0            # Last time a page was watching
        self.sha, self.snap = "", None
        self.lock = threading.Lock()
        self.token = self._token()
        i18n.use(self.cfg.data["ui"]["lang"])

    def _token(self) -> str:
        p = self.home / "token"
        with contextlib.suppress(OSError):
            if t := p.read_text().strip():
                return t
        t = secrets.token_urlsafe(24)
        write_text(p, t)
        return t

    def _job_event(self, kind: str, data: dict) -> None:
        self.hub.send(kind, data)
        if kind == "job":
            self.poke()

    def poke(self) -> None:
        self.wake.set()

    def snapshot(self, force: bool = False) -> dict:
        with self.lock:
            if force or not self.snap or time.time() - self.snap["now"] > 1:
                w = self.world.collect()
                w["ui"] = {"onboarded": self.cfg.data["onboarded"], **self.cfg.data["ui"], "limit": self.cfg.data["limit"]}
                w["upkeep"] = {k: {"ok": v["ok"], "found": v["found"], "busy": v["busy"], "error": v["error"]} for k, v in self.upkeep.view().items()}
                self.snap = w
            return self.snap

    # ---- Background

    def start(self) -> None:
        for f in (self._look, self.quota.loop, lambda: self.upkeep.loop(self.stop, self.watched), self._sweep):
            threading.Thread(target=f, daemon=True).start()

    def watched(self) -> bool:
        return bool(self.hub.clients)

    def _look(self) -> None:
        last = 0.0
        while not self.stop.is_set():
            if not self.hub.clients:
                self.wake.wait(0.5)
                self.wake.clear()
                continue
            self.quota.wanted = time.time()
            self.wake.wait(1.0)
            self.wake.clear()
            gap = 0.25 - (time.time() - last)
            if gap > 0:
                time.sleep(gap)
            last = time.time()
            try:
                w = self.snapshot(force=True)
                sha = hashlib.sha1(json.dumps({**w, "now": 0}, ensure_ascii=False).encode()).hexdigest()
                if sha != self.sha:
                    self.sha = sha
                    self.hub.send("state", w)
            except Exception:
                log.exception(tr("Error while looking around"))
                time.sleep(2)

    def _sweep(self) -> None:
        while not self.stop.wait(30):
            if any(j.driver and not j.busy for j in list(self.jobs.items.values())):
                self.snapshot()  # Check first whether helpers are still busy
                self.jobs.sweep()

    def close(self) -> None:
        self.stop.set()
        self.quota.stop.set()
        self.wake.set()
        self.upkeep.close()
        self.jobs.shutdown()


# ---------------------------------------------------------------- Changes and files (read-only)

def git(root: str, *args: str, limit: int = 400_000) -> str:
    """Asks git read-only questions. Project settings may hook in outside programs, so all of them are turned off."""
    cmd = ["git", "-C", root, "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "diff.external=", "--no-optional-locks", *args]
    try:
        r = subprocess.run(cmd, capture_output=True, timeout=12, stdin=subprocess.DEVNULL, env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_PAGER": "cat"})
    except (OSError, subprocess.SubprocessError):
        return ""
    return r.stdout[:limit].decode("utf-8", "replace") if r.returncode in (0, 1) else ""


def changes(root: str) -> dict:
    top = git(root, "rev-parse", "--show-toplevel").strip()
    if not top:
        return {"git": False, "files": [], "branch": ""}
    head = git(root, "rev-parse", "--verify", "-q", "HEAD").strip()
    files = []
    for x in git(root, "status", "--porcelain=v1", "-z", "--untracked-files=normal", "--", ".").split("\0"):
        if len(x) > 3 and x[2] == " ":
            files.append({"s": "new" if "?" in x[:2] or "A" in x[:2] else "del" if "D" in x[:2] else "mod", "p": os.path.relpath(os.path.join(top, x[3:]), root), **({"dir": True} if x.endswith("/") else {})})
    diff = {}
    if head:
        body = git(root, "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--relative", "HEAD", "--", ".")
        for part in re.split(r"(?m)^diff --git ", body)[1:]:
            m = re.search(r"(?m)^\+\+\+ b/(.*)$", part) or re.search(r"(?m)^--- a/(.*)$", part)
            h = part.find("\n@@")
            if m and h > 0 and not SECRETS.search(m[1]):
                diff[m[1].rstrip("\t")] = hide(part[h + 1:])[:20_000]
    for f in files:
        f["diff"] = diff.get(f["p"], "")
    return {"git": True, "branch": git(root, "branch", "--show-current").strip(), "files": files[:200], "more": max(0, len(files) - 200)}


def browse(path: str, known: set[str]) -> dict:
    """For choosing a folder: lists folder names only."""
    p = Path(path or Path.home()).expanduser()
    if not p.is_absolute() or not p.is_dir():
        raise ConfigError(tr("This folder does not exist."))
    rows = []
    try:
        for e in os.scandir(p):
            with contextlib.suppress(OSError):
                if not e.name.startswith(".") and e.is_dir():
                    rows.append({"name": e.name, "path": e.path, "code": any(os.path.exists(os.path.join(e.path, m)) for m in (".git", ".holon", "package.json", "pyproject.toml", "Cargo.toml", "go.mod")), "on": os.path.realpath(e.path) in known})
    except PermissionError as e:
        raise ConfigError(tr("The system does not allow reading this folder.")) from e
    rows.sort(key=lambda r: (not r["code"], r["name"].lower()))
    return {"path": str(p), "up": str(p.parent) if p != p.parent else "", "home": str(Path.home()), "rows": rows[:400]}


# ---------------------------------------------------------------- API

def build(o: Office, port: int) -> Starlette:
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}

    def guard(req: Request, api: bool) -> Response | None:
        if req.headers.get("host") not in hosts:
            return JSONResponse({"error": tr("This address is not accepted.")}, 403)
        origin = req.headers.get("origin")
        if origin and origin not in {f"http://{h}" for h in hosts}:
            return JSONResponse({"error": tr("This origin is not accepted.")}, 403)
        if api and not secrets.compare_digest(req.headers.get("x-holon-token", "").encode(), o.token.encode()):
            return JSONResponse({"error": tr("No token. Open the office by running \"holon office\" in a terminal.")}, 401)
        return None

    def api(fn, body=True):
        async def run(req: Request):
            if bad := guard(req, True):
                return bad
            try:
                if req.method == "POST":
                    raw = await req.body()
                    if len(raw) > 2_000_000:
                        raise ConfigError(tr("The content is too large."))
                    q = json.loads(raw or b"{}")
                    if not isinstance(q, dict):
                        raise ValueError
                else:
                    q = dict(req.query_params)
                r = await asyncio.to_thread(fn, q)
                return r if isinstance(r, Response) else JSONResponse(r if r is not None else {"ok": True})
            except (ConfigError, JobError, HolonError) as e:
                return JSONResponse({"error": str(e)}, 400)
            except ValueError:
                return JSONResponse({"error": tr("The request has the wrong format.")}, 400)
            except Exception:
                log.exception(tr("Request failed: %s"), req.url.path)
                return JSONResponse({"error": tr("Something went wrong inside the office. Details are in the log.")}, 500)
        return run

    def project(q) -> str:
        """Only projects the office knows; the page cannot point at any other directory."""
        p = str(q.get("project") or "")
        if p not in o.world.index and not o.cfg.project(p):
            o.snapshot(force=True)
        if p not in o.world.index and not o.cfg.project(p):
            raise ConfigError(tr("This project is not in the office."))
        return p

    def inside(root: str, rel: str) -> str:
        f = os.path.realpath(os.path.join(root, rel))
        if not f.startswith(os.path.realpath(root) + os.sep) or not os.path.isfile(f) or SECRETS.search(f):
            raise ConfigError(tr("This file cannot be opened."))
        return f

    async def stream(req: Request):
        if bad := guard(req, True):
            return bad
        q: asyncio.Queue = asyncio.Queue()

        async def body():
            o.hub.clients.add(q)
            try:
                w = await asyncio.to_thread(o.snapshot)
                yield f"event: state\ndata: {json.dumps(w, ensure_ascii=False)}\n\n"
                o.poke()
                while not o.hub.closing:
                    try:
                        x = await asyncio.wait_for(q.get(), 15)
                    except asyncio.TimeoutError:
                        yield tr(": still here\n\n")
                        continue
                    if x is None:
                        break
                    yield x
            finally:
                o.hub.clients.discard(q)
        return StreamingResponse(body(), media_type="text/event-stream", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

    def pulse(_):
        """For the editor's status bar: how many are busy, how many things wait for you."""
        ps = o.snapshot()["projects"]
        return {"work": sum(a["state"] == "work" for p in ps for a in p["agents"]), "waits": [
            *({"id": f"{p['id']}|{a['id']}|{a['ask'].get('q')}", "root": p["id"], "project": p["name"], "text": tr("{0} is asking you: {1}", a['name'], a['ask'].get('q') or tr("something"))} for p in ps for a in p["agents"] if a["state"] == "ask" and a["ask"]),
            *({"id": f"{p['id']}|{d['id']}", "root": p["id"], "project": p["name"], "text": tr("For you to decide: {0}", d['t'])} for p in ps for d in p["pend"])]}

    def settings(_):
        return {"config": o.cfg.get(), "agents": o.upkeep.view(), "editors": editors.listing(), "projects": o.world.listing(), "notice": o.cfg.notice, "version": app_version(), "home": str(o.home), "autostart": autostart.state()}

    def config(q):
        o.cfg.patch(q)
        i18n.use(o.cfg.data["ui"]["lang"] or o.lang)
        o.poke()
        return settings(q)

    def add(q):
        o.cfg.add_project(q.get("path"))
        o.poke()
        return settings(q)

    def folders(q):
        return browse(q.get("path") or "", set(o.world.index) | {p["path"] for p in o.cfg.get()["projects"]})

    def say(q):
        p, fam, sid = project(q), str(q.get("family") or ""), str(q.get("sid") or "") or None
        s = o.world.find(p, sid) if sid else None
        j = o.jobs.by_sid(fam, sid) if sid else None
        if s and not (j and j.driver) and s.turn == "run" and time.time() - s.last < 600:
            raise JobError(tr("It is busy elsewhere, in an editor or terminal. Wait for this turn to finish, so two sides do not edit at once."))
        if sid and not s and not j:
            raise JobError(tr("This conversation was not found."))
        pics = [str(x) for x in q.get("images") or [] if os.path.realpath(str(x)).startswith(os.path.realpath(o.home / "files") + os.sep)]
        j = o.jobs.say(s.cwd if s and os.path.isdir(s.cwd or "") else p, fam, str(q.get("text") or ""), sid, str(q.get("seat") or ""), str(q.get("mode") or ""), text_or_none(q, "model"), text_or_none(q, "effort"), pics, str(q.get("when") or "now"), s.path if s and not s.quiet else "")
        return {"job": j.id, "sid": j.sid or j.id}

    def talk(q):
        p, sid = project(q), str(q.get("sid") or "")
        s = o.world.find(p, sid)
        j = next((x for x in o.jobs.items.values() if sid in (x.sid, x.id)), None)
        if j:
            return {"talk": o.jobs.history(j), "job": j.view(), "caps": {"models": j.caps.get("models") or [], "commands": j.caps.get("commands") or []}}
        if s and s.path and not s.quiet:
            return {"talk": transcript(s.family, s.path), "job": None}
        return {"talk": [{"who": "it", "t": s.said, "at": s.last, "acts": []}] if s and s.said else [], "job": None, "thin": True}

    def helper(q):
        """The full story of one helper."""
        s = o.world.find(project(q), str(q.get("sid") or ""))
        h = next((h for h in s.helpers if h.id[-12:] == q.get("id")), None) if s else None
        if not h:
            raise JobError(tr("It has handed in its work and left."))
        rows = [json.loads(json.dumps(x)) for x in _side(h)]
        return {"talk": rows, "view": h.view(time.time())}

    def decide(q):
        o.jobs.decide(str(q.get("job")), str(q.get("ask")), str(q.get("choice")), q.get("text") or "", q.get("answers"))

    def seen(q):
        o.world.look_at(project(q), str(q.get("id") or "")[:40])
        o.poke()

    def upd(q):
        if why := o.upkeep.update(str(q.get("id"))):
            raise ConfigError(why)

    def begin(what):
        def run(q):
            if why := what(q):
                raise ConfigError(why)
            return o.upkeep.view()
        return run

    def chk(q):
        k = str(q.get("id") or "")
        if k not in o.cfg.get()["agents"]:
            raise ConfigError(tr("Unknown agent."))
        o.upkeep.look(k, force=True)
        return o.upkeep.view()

    def open_(q):
        p = project(q)
        ed = q.get("editor") or o.cfg.project(p).get("editor") or o.cfg.get()["editor"]
        if not editors.open_in(ed, p, str(q.get("file") or ""), int(q.get("line") or 0)):
            raise ConfigError(tr("Could not open it. The file may be gone."))

    def goto(q):
        p = project(q)
        ed, url = o.world.link(p, str(q.get("sid") or ""))
        if not editors.jump(ed, p, url):
            open_(q)

    def file(q):
        f = inside(project(q), str(q.get("path") or ""))
        if re.search(r"\.(png|jpe?g|gif|webp)$", f, re.I):
            return FileResponse(f, headers={"Cache-Control": "no-store"})
        if os.path.getsize(f) > 2_000_000:
            raise ConfigError(tr("The file is too large. Open it in your editor."))
        b = Path(f).read_bytes()[:200_000]
        if b"\0" in b[:4000]:
            raise ConfigError(tr("This is not a text file. Open it in your editor."))
        return {"text": hide(b.decode("utf-8", "replace"))}

    def image(q):
        """Pictures in conversations: only those the office received or a drawing step produced."""
        f = os.path.realpath(str(q.get("path") or ""))
        ok = f.startswith(os.path.realpath(o.home / "files") + os.sep) or any(os.path.realpath(a["image"]) == f for j in o.jobs.items.values() for t in j.talk for a in t["acts"] if a.get("image"))
        if not ok or not os.path.isfile(f):
            raise ConfigError(tr("This picture was not found."))
        return FileResponse(f, headers={"Cache-Control": "no-store"})

    async def upload(req: Request):
        if bad := guard(req, True):
            return bad
        b = b""
        async for part in req.stream():
            b += part
            if len(b) > 12_000_000:
                return JSONResponse({"error": tr("The picture is too large, 12 MB at most.")}, 400)
        ext = next((e for m, e in IMAGES.items() if b.startswith(m)), "")
        if not ext:
            return JSONResponse({"error": tr("Only PNG, JPG, GIF and WebP pictures are accepted.")}, 400)
        d = o.home / "files"
        d.mkdir(mode=0o700, exist_ok=True)
        f = d / (hashlib.sha1(b).hexdigest()[:20] + ext)
        f.write_bytes(b)
        f.chmod(0o600)
        return JSONResponse({"path": str(f)})

    def holon_decide(q):
        h = Holon(project(q))
        h.decide(str(q.get("id")), bool(q.get("yes")), HUMAN, str(q.get("note") or "")[:2000])
        o.poke()

    def holon_answer(q):
        text = str(q.get("text") or "").strip()
        if not text:
            raise ConfigError(tr("Write your answer first."))
        Holon(project(q)).answer(str(q.get("id")), HUMAN, text[:4000])
        o.poke()

    def steps(q) -> list[connect.Step]:
        found = [k for k, v in o.upkeep.view().items() if v["found"] and k in connect.VENDORS]
        return connect.prepare(Path(project(q)), found, str(q.get("title") or "")[:60])

    def holon_plan(q):
        """What setting up (or completing) this project's ledger would change. Changes nothing."""
        return {"steps": [{"what": s.what, "where": s.where, "why": s.why} for s in steps(q)]}

    def holon_init(q):
        bad = connect.apply(steps(q))
        o.poke()
        if bad:
            raise ConfigError(tr("Part of it did not work: {0}", "; ".join(f"{s.where}: {e}" for s, e in bad)))

    def holon_goal(q):
        h = Holon(project(q))
        g = h.update_goal(HUMAN, title=str(q.get("title") or "").strip()[:120] or None, status="todo", next_text=str(q.get("next") or "")[:2000] or None)
        o.poke()
        return {"id": g["id"]}

    def plugin(q):
        ok, out = editors.install_plugin(str(q.get("editor") or "vscode"), o.home)
        if not ok:
            raise ConfigError(tr("Not installed: ") + out)
        return settings(q)

    def auto(q):
        why = autostart.turn(bool(q.get("on")), port)
        if why:
            raise ConfigError(why)
        return settings(q)

    def doctor(_):
        return report(o, port)

    async def health(req: Request):
        return guard(req, False) or JSONResponse({"app": "holon-office", "version": app_version(), "pid": os.getpid()})

    async def static(req: Request):
        if bad := guard(req, False):
            return bad
        name = req.path_params.get("path") or "index.html"
        f = (STATIC / name).resolve()
        if not str(f).startswith(str(STATIC.resolve())) or not f.is_file():
            return Response(tr("Page not found."), 404, media_type="text/plain; charset=utf-8")
        headers = {"Cache-Control": "no-cache", "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cross-Origin-Resource-Policy": "same-origin"}
        if name == "index.html":  # the page reads its language from <html lang>
            o.lang = i18n.pick(req.headers.get("accept-language"))
            i18n.use(o.cfg.data["ui"]["lang"] or o.lang)
            return Response(f.read_text("utf-8").replace('<html lang="en">', f'<html lang="{"zh-CN" if i18n.current() == "zh" else "en"}">', 1), media_type="text/html; charset=utf-8", headers=headers)
        return FileResponse(f, headers=headers)

    @contextlib.asynccontextmanager
    async def life(_):
        o.hub.loop = asyncio.get_running_loop()
        o.start()
        yield
        await asyncio.to_thread(o.close)

    get = {"pulse": pulse, "settings": settings, "browse": folders, "talk": talk, "helper": helper, "archive": lambda q: o.world.archive(project(q)), "rewind": lambda q: o.world.rewind(min(72, max(1, float(q.get("hours") or 24)))),
           "changes": lambda q: changes(project(q)), "file": file, "image": image, "doctor": doctor, "holon/plan": holon_plan}
    post = {"config": config, "projects": add, "say": say, "stop": lambda q: o.jobs.stop(str(q.get("job"))), "decide": decide, "seen": seen, "do": lambda q: o.jobs.do(str(q.get("job")), str(q.get("what"))),
            "tune": lambda q: o.jobs.tune(str(q.get("job")), str(q.get("mode") or ""), text_or_none(q, "model"), text_or_none(q, "effort")), "agents/check": chk, "agents/update": upd, "agents/install": begin(lambda q: o.upkeep.install(str(q.get("id")))),
            "agents/login": begin(lambda q: o.upkeep.login(str(q.get("id")), str(q.get("how") or ""))), "agents/code": lambda q: o.upkeep.type(str(q.get("id")), str(q.get("text") or "")), "agents/cancel": lambda q: o.upkeep.cancel(str(q.get("id"))), "open": open_, "goto": goto,
            "holon/decide": holon_decide, "holon/answer": holon_answer, "holon/init": holon_init, "holon/goal": holon_goal, "plugin": plugin, "autostart": auto}
    return Starlette(lifespan=life, routes=[
        Route("/api/health", health), Route("/api/stream", stream), Route("/api/upload", upload, methods=["POST"]),
        *(Route(f"/api/{k}", api(f)) for k, f in get.items()), *(Route(f"/api/{k}", api(f), methods=["POST"]) for k, f in post.items()),
        Route("/", static), Route("/{path:path}", static)])


def _side(h) -> list[dict]:
    """Vendors mark a helper's record as a side branch; read it here as the main line."""
    if h.family != "claude":
        return transcript(h.family, h.s.path)
    import tempfile
    with tempfile.NamedTemporaryFile("w", suffix=".jsonl", encoding="utf-8") as f, open(h.s.path, encoding="utf-8") as src:
        for line in src:
            f.write(line.replace('"isSidechain":true', '"isSidechain":false', 1))
        f.flush()
        return transcript("claude", f.name)


def report(o: Office, port: int) -> dict:
    """Diagnostics: look here first when something is off. Contains no conversations."""
    unknown: dict[str, int] = {}
    for j in o.jobs.items.values():
        for k, n in (j.driver.unknown if j.driver else {}).items():
            unknown[tr("{0}: {1}", j.family, k)] = unknown.get(tr("{0}: {1}", j.family, k), 0) + n
    f = o.home / "office.log"
    lines = f.read_text("utf-8", "replace").splitlines()[-30:] if f.exists() else []
    return {"version": app_version(), "python": sys.version.split()[0], "system": sys.platform, "port": port, "home": str(o.home), "page": (STATIC / "index.html").exists(), "agents": o.upkeep.view(), "editors": editors.listing(),
            "quota": o.quota.problem, "unknown": unknown, "sessions": len(o.watch.items), "talks": len(o.jobs.items), "busy": len(o.jobs.busy()), "log": [hide(x) for x in lines]}


# ---------------------------------------------------------------- Starting up

def alive(port: int) -> dict | None:
    try:
        with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/api/health"), timeout=1.5) as r:
            d = json.loads(r.read())
            return d if d.get("app") == "holon-office" else None
    except (OSError, ValueError):
        return None


def running(home: Path) -> dict | None:
    r = read_json(home / "run.json") or {}
    h = alive(r["port"]) if r.get("port") else None
    return {**h, "port": r["port"]} if h else None


def free(port: int) -> int:
    for p in range(port, port + 30):
        with socket.socket() as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    raise OSError(tr("The ports nearby are all in use. Choose another one with --port."))


def link(home: Path, port: int, project: str = "") -> str:
    from urllib.parse import quote
    return f"http://127.0.0.1:{port}/#t={(home / 'token').read_text().strip()}" + (f"&p={quote(project)}" if project else "")


def serve(port: int = PORT, open_browser: bool = True, project: str = "", quiet: bool = False) -> int:
    import uvicorn
    home = data_dir()
    if r := running(home):
        print(tr("The office is already open: {0}", link(home, r['port'], project)))
        if open_browser:
            webbrowser.open(link(home, r["port"], project))
        return 0
    h = logging.handlers.RotatingFileHandler(home / "office.log", maxBytes=500_000, backupCount=1, encoding="utf-8")
    h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    logging.getLogger("holon").addHandler(h)
    logging.getLogger("uvicorn.error").addHandler(h)
    o, port = Office(home), free(port)
    write_json(home / "run.json", {"pid": os.getpid(), "port": port})
    srv = uvicorn.Server(uvicorn.Config(build(o, port), host="127.0.0.1", port=port, log_level="warning", access_log=False, timeout_graceful_shutdown=4, lifespan="on"))
    old = srv.handle_exit

    def leave(sig, frame):  # Release the long connections first, then wind down
        o.hub.close()
        old(sig, frame)
    srv.handle_exit = leave
    for sig in (signal.SIGTERM, signal.SIGINT):  # uvicorn raises the signal again after winding down; catch it here so the cleanup below still runs
        signal.signal(sig, lambda *_: None)
    url = link(home, port, project)
    if not quiet:
        print(tr("The office is open: {0}\nPress Ctrl+C to close it, or run \"holon office stop\".", url), flush=True)
    if open_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.run()
    finally:
        if (read_json(home / "run.json") or {}).get("pid") == os.getpid():
            (home / "run.json").unlink(missing_ok=True)
    return 0


def shut(home: Path) -> bool:
    r = running(home)
    if not r:
        return False
    os.kill(r["pid"], signal.SIGTERM)
    for _ in range(100):
        time.sleep(0.1)
        if not alive(r["port"]):
            return True
    return False
