"""Versions, updates and checks of the vendors' programs.

- Version and source: where it is installed and what updates it (bundled with a VS Code extension, or by its own update command).
- Installing, signing in, updating: only after a click, and only with the vendor's own official commands, see holon.agents.catalog.
- Checking: when the version changes, shake hands with it once (no message, no quota) to confirm that talking still works and what it supports.
  When the handshake fails the page says so, and the other agents keep working.
"""
from __future__ import annotations

import queue
import re
import shlex
import subprocess
import tempfile
import threading
import time

from ..agents import catalog, setup
from ..agents.catalog import ANSI, clean_env, version
from ..i18n import tr
from .config import Config
from .drivers import KINDS, find, hide
from .editors import cli
from .paths import read_json, write_json
from .sessions import clip

KEEP = 12  # lines of installer or sign-in output shown on the page


def update_cmd(cfg: dict, b: str, via: str) -> list[str] | None:
    if cfg["kind"] in catalog.VENDORS:
        return catalog.update_cmd(cfg["kind"], b, via, cli)
    try:
        return shlex.split(cfg.get("update") or "") or None
    except ValueError:
        return None


def check(cfg: dict, wait: float = 20) -> dict:
    """Handshake: start a process, ask who it is and what it supports, then close it."""
    q: queue.Queue = queue.Queue()
    d = KINDS[cfg["kind"]](dict(cfg), tempfile.gettempdir(), q.put)
    d.checking = True
    need = {"claude": ("models",), "codex": ("models", "account"), "agy": ("version",)}.get(cfg["kind"], ())
    out, end, err = {}, time.time() + wait, tr("no answer")
    try:
        d.start(None)
        while time.time() < end:
            try:
                e = q.get(timeout=0.5)
            except queue.Empty:
                continue
            if e["k"] == "caps":
                out = dict(e["caps"])
                if all(out.get(k) for k in need):
                    return {"ok": True, "caps": out, "error": ""}
            elif e["k"] in ("exit", "turn") and e.get("error"):
                err = e["error"]
                break
            elif e["k"] == "exit":
                err = tr("the program quit by itself")
                break
    except (OSError, ValueError) as e:
        err = str(e)
    finally:
        d.close()
    if out and cfg["kind"] == "acp":
        return {"ok": True, "caps": out, "error": ""}
    return {"ok": False, "caps": out, "error": hide(clip(err, 200))}


def agy_models(b: str) -> list[dict]:
    try:
        r = subprocess.run([b, "models"], capture_output=True, text=True, timeout=25, stdin=subprocess.DEVNULL, env=clean_env())
    except (OSError, subprocess.SubprocessError):
        return []
    rows = [x.strip().split(None, 1) for x in ANSI.sub("", r.stdout).splitlines()]
    return [{"id": x[0], "label": x[1].strip() if len(x) > 1 else x[0], "desc": "", "efforts": []} for x in rows if x and re.fullmatch(r"[a-z0-9][a-z0-9._-]{3,}", x[0])]


class Upkeep:
    def __init__(self, cfg: Config, publish=lambda: None):
        self.cfg, self.publish = cfg, publish
        self.path = cfg.home / "agents.json"
        raw = read_json(self.path, {})
        self.known: dict[str, dict] = raw if isinstance(raw, dict) else {}
        self.busy: dict[str, str] = {}
        self.live: dict[str, dict] = {}  # an install or sign-in in progress: {lines, url}
        self.procs: dict[str, subprocess.Popen] = {}
        self.lock = threading.Lock()
        self.looked = self.told = 0.0

    def view(self) -> dict:
        """For the settings and the welcome page."""
        out = {}
        for k, a in self.cfg.get()["agents"].items():
            b, x = find(a["kind"], a), self.known.get(k) or {}
            same = x.get("bin") == b
            src = catalog.source(a["kind"], b) if b else {"from": "", "via": ""}
            out[k] = {"found": bool(b), "bin": b or "", "from": src["from"], "version": x.get("version", "") if same else "", "was": x.get("was", ""), "checked": x.get("at", 0) if same else 0, "ok": x.get("ok") if same else None,
                      "error": x.get("error", "") if same else "", "models": x.get("models") or [], "commands": x.get("commands") or [], "account": x.get("account", ""), "steer": bool(x.get("steer")), "images": bool(x.get("images")),
                      "busy": self.busy.get(k, ""), "log": x.get("log", ""), "can_update": bool(b and update_cmd(a, b, src["via"])), "via": src["via"],
                      "login": x.get("login") if same else None, "live": self.live.get(k, {}), **({"install": catalog.install_text(k), "docs": catalog.VENDORS[k].docs} if k in catalog.VENDORS else {})}
        return out

    def _save(self, k: str, x: dict) -> None:
        with self.lock:
            self.known[k] = {**(self.known.get(k) or {}), **x}
            write_json(self.path, self.known)
        self.publish()

    def look(self, only: str = "", force: bool = False, mine: bool = False) -> None:
        """Look at the version; when it changed or was never checked, check it."""
        for k, a in self.cfg.get()["agents"].items():
            if (only and k != only) or (not only and not a["on"]) or (k in self.busy and not mine):
                continue
            b = find(a["kind"], a)
            if not b:
                continue
            old = self.known.get(k) or {}
            v = version(b)
            if not force and old.get("bin") == b and old.get("version") == v and old.get("ok") and time.time() - old.get("at", 0) < 7 * 86400:
                continue
            self.busy[k] = "check"
            self.publish()
            try:
                r = check(a)
                c = r["caps"]
                models = c.get("models") or (agy_models(b) if a["kind"] == "agy" and r["ok"] else []) or old.get("models") or []
                was = old.get("version") if old.get("version") and old["version"] != v else old.get("was", "")
                x = {"bin": b, "version": v or c.get("version", ""), "was": was, "at": time.time(), "ok": r["ok"], "error": r["error"], "models": models, "commands": c.get("commands") or old.get("commands") or [],
                     "account": c.get("account") or "", "steer": c.get("steer"), "images": c.get("images"), "login": c.get("login")}
                if a["kind"] in catalog.VENDORS and x["login"] is not True and not r["ok"]:
                    x["login"] = catalog.signed_in(a["kind"], b)
                if x["login"] is False:
                    x.update(ok=False, error=tr("Not signed in yet."))
                self._save(k, x)  # before it counts as idle, so nobody sees the old result in between
            finally:
                self.busy.pop(k, None)
                self.publish()

    def _check(self, k: str, log: str) -> None:
        """After an install, sign-in or update: keep what it printed, then check, without looking idle in between."""
        self.busy[k] = "check"
        try:
            self._save(k, {"log": log})
            self.look(k, force=True, mine=True)
        finally:
            if self.busy.pop(k, None):
                self.publish()

    def update(self, k: str) -> str:
        """The user clicked update. Returns an empty string when it started, otherwise the reason why not."""
        a = self.cfg.get()["agents"].get(k)
        b = find(a["kind"], a) if a else None
        if not b:
            return tr("Program not found.")
        if k in self.busy:
            return tr("Already working on it, one moment.")
        cmd = update_cmd(a, b, catalog.source(a["kind"], b)["via"])
        if not cmd:
            return tr("This program did not say how to update it. Update it the way you installed it.")
        self.busy[k] = "update"
        self.publish()

        def go():
            try:
                r = subprocess.run(cmd, capture_output=True, text=True, timeout=600, stdin=subprocess.DEVNULL, env=clean_env())
                out, ok = ANSI.sub("", r.stdout + "\n" + r.stderr).strip(), r.returncode == 0
            except (OSError, subprocess.SubprocessError) as e:
                out, ok = str(e), False
            self._check(k, hide((tr("The update command failed:\n") if not ok else "") + out[-1500:]))
        threading.Thread(target=go, daemon=True).start()
        return ""

    # ---- Installing and signing in: only after a click, only the vendor's own commands

    def _begin(self, k: str, what: str) -> str:
        if k not in catalog.VENDORS:
            return tr("Unknown agent.")
        if k in self.busy:
            return tr("Already working on it, one moment.")
        self.busy[k], self.live[k] = what, {"lines": [], "url": ""}
        self.publish()
        return ""

    def _line(self, k: str, text: str) -> None:
        x = self.live.get(k)
        if x is None:
            return
        x["lines"] = [*x["lines"], hide(clip(text, 300))][-KEEP:]
        if new := not x["url"] and (m := setup.URL.search(text)) and not re.match(r"https?://(localhost|127\.0\.0\.1)", m[0]):
            x["url"] = m[0]
        if new or time.time() - self.told > 0.7:  # installers can print a lot
            self.told = time.time()
            self.publish()

    def _end(self, k: str, log: str) -> None:
        self.procs.pop(k, None)
        self.live.pop(k, None)
        self._check(k, log)

    def install(self, k: str) -> str:
        """Runs the vendor's installer. Returns why it cannot start, or an empty string."""
        if (a := self.cfg.get()["agents"].get(k)) and find(a["kind"], a):
            return tr("It is already installed.")
        if why := self._begin(k, "install"):
            return why

        def go():
            ok = False
            try:
                ok = setup.install(k, lambda t: self._line(k, t))
            finally:
                last = "\n".join((self.live.get(k) or {}).get("lines", []))
                more = catalog.npm_text(k)
                self._end(k, "" if ok else tr("The installer did not succeed:") + "\n" + last + ("\n\n" + tr("You can try this in a terminal instead: {0}", more) if more else ""))
        threading.Thread(target=go, daemon=True).start()
        return ""

    def login(self, k: str, how: str = "") -> str:
        """Starts the vendor's own sign-in, which opens the browser. Returns why it cannot start, or an empty string."""
        a = self.cfg.get()["agents"].get(k)
        b = find(a["kind"], a) if a else None
        if not b:
            return tr("Program not found.")
        if why := self._begin(k, "login"):
            return why

        def go():
            code = -1
            try:
                code = setup.stream(catalog.login_cmd(k, b, how), lambda t: self._line(k, t), 600, lambda p: self.procs.__setitem__(k, p))
            finally:
                x = self.live.get(k) or {}
                self._end(k, "" if code == 0 or x.get("stopped") else tr("Signing in did not succeed:") + "\n" + "\n".join(x.get("lines", [])))
        threading.Thread(target=go, daemon=True).start()
        return ""

    def type(self, k: str, text: str) -> None:
        """Some sign-ins ask for a code from the browser; this passes it to the vendor's program and nowhere else."""
        p = self.procs.get(k)
        if p and p.stdin:
            try:
                p.stdin.write(text.strip()[:2000] + "\n")
                p.stdin.flush()
            except (OSError, ValueError):
                pass

    def cancel(self, k: str) -> None:
        if p := self.procs.get(k):
            self.live.get(k, {})["stopped"] = True
            p.terminate()

    def close(self) -> None:
        for k in list(self.procs):
            self.cancel(k)

    def loop(self, stop: threading.Event, wanted) -> None:
        """While someone is watching, look at the versions every 10 minutes. This also notices extensions that updated themselves."""
        while not stop.wait(1.5):
            if wanted() and time.time() - self.looked > 600:
                self.looked = time.time()
                try:
                    self.look()
                except Exception:  # A failed check must not affect anything else
                    self.busy.clear()
