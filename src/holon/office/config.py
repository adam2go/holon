"""Settings: one JSON file, edited from the page or by hand. Checked item by item when read; a bad item falls back to its default without voiding the rest."""
from __future__ import annotations

import copy
import os
import re
import shlex
import threading
import time
from pathlib import Path

from ..i18n import LANGS, tr
from .paths import data_dir, read_json, write_json

VERSION = 2  # 1: before the office had languages, always Chinese
MODES = ("plan", "ask", "edit", "auto")
BUILTIN = {
    "claude": {"label": "Claude", "color": "#e8613a"},
    "codex": {"label": "Codex", "color": "#1c7f86"},
    "agy": {"label": "Antigravity", "color": "#6a5fd6"},
}
EDITORS = ("vscode", "cursor", "windsurf", "vscode-insiders", "zed", "idea", "finder")
HAIR = ("bun", "curl", "bob", "side", "pony", "cap", "spike", "flat", "swirl")
TOPS = ("stripe", "scarf", "tee", "hood", "bib")

DEFAULTS = {
    "version": VERSION,
    "onboarded": False,
    "discover": True,
    "projects": [],
    "agents": {k: {"kind": k, "on": True, "label": v["label"], "color": v["color"], "bin": "", "model": "",
                   "effort": "", "mode": "edit"} for k, v in BUILTIN.items()},
    "quota": True,
    "limit": 4,
    "editor": "vscode",
    "people": {},
    "ui": {"lang": "", "sound": True, "music": False, "notify": False, "motion": "full", "light": "auto",
           "me": {"name": "", "color": "#f6b92f", "hair": "side", "top": "hood", "skin": 0, "hc": 1,
                  "glasses": False, "phones": False}},
}


class ConfigError(Exception):
    pass


def _str(v, n: int = 200) -> str:
    return re.sub(r"[\x00-\x1f]", " ", v).strip()[:n] if isinstance(v, str) else ""


def _color(v, d: str) -> str:
    return v if isinstance(v, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", v) else d


def _pick(v, allowed, d):
    return v if v in allowed else d


def _bool(v, d: bool) -> bool:
    return v if isinstance(v, bool) else d


def _look(v: dict, d: dict | None = None) -> dict:
    """How a person looks. Missing parts stay missing; the page deals them out by number."""
    d, out = d or {}, {}
    if not isinstance(v, dict):
        return dict(d)
    for key, allowed in (("hair", HAIR), ("top", TOPS)):
        x = _pick(v.get(key), allowed, d.get(key))
        if x:
            out[key] = x
    for key in ("skin", "hc"):
        x = v.get(key)
        x = x if isinstance(x, int) and not isinstance(x, bool) and 0 <= x < 6 else d.get(key)
        if x is not None:
            out[key] = x
    for key in ("glasses", "phones"):
        if isinstance(v.get(key), bool) or key in d:
            out[key] = _bool(v.get(key), d.get(key, False))
    return out


def clean(raw) -> dict:
    """Turns input from anywhere into valid settings."""
    raw, c = raw if isinstance(raw, dict) else {}, copy.deepcopy(DEFAULTS)
    for k in ("onboarded", "discover", "quota"):
        c[k] = _bool(raw.get(k), c[k])
    lim = raw.get("limit")
    c["limit"] = min(12, max(1, lim)) if isinstance(lim, int) and not isinstance(lim, bool) else c["limit"]
    c["editor"] = _pick(raw.get("editor"), EDITORS, c["editor"])

    seen = set()
    for p in raw.get("projects") or [] if isinstance(raw.get("projects"), list) else []:
        path = _str(p.get("path"), 1000) if isinstance(p, dict) else ""
        if not path or not os.path.isabs(path) or path in seen:
            continue
        seen.add(path)
        th = p.get("theme")
        c["projects"].append({"path": path, "name": _str(p.get("name"), 40), "hidden": _bool(p.get("hidden"), False),
                              "added": _bool(p.get("added"), False), "editor": _pick(p.get("editor"), EDITORS, ""),
                              "theme": th if isinstance(th, int) and not isinstance(th, bool) and 0 <= th < 6 else None})

    ags = raw.get("agents") if isinstance(raw.get("agents"), dict) else {}
    for k, a in ags.items():
        if not isinstance(a, dict):
            continue
        if k in BUILTIN:
            base = c["agents"][k]
            c["agents"][k] = {**base, "on": _bool(a.get("on"), True), "bin": _str(a.get("bin"), 500), "model": _str(a.get("model"), 80),
                              "effort": _str(a.get("effort"), 20), "mode": _pick(a.get("mode"), MODES, base["mode"])}
        elif re.fullmatch(r"[a-z][a-z0-9-]{1,23}", k):
            cmd = _str(a.get("command"), 500)
            if not cmd:
                continue
            c["agents"][k] = {"kind": "acp", "on": _bool(a.get("on"), True), "label": _str(a.get("label"), 20) or k, "color": _color(a.get("color"), "#4f7a4a"),
                              "command": cmd, "model": _str(a.get("model"), 80), "effort": "", "mode": _pick(a.get("mode"), MODES, "edit")}

    ppl = raw.get("people") if isinstance(raw.get("people"), dict) else {}
    for k, v in list(ppl.items())[:500]:
        if isinstance(k, str) and "|" in k and isinstance(v, dict):
            one = {"name": _str(v.get("name"), 16), "look": _look(v.get("look"))}
            if one["name"] or one["look"]:
                c["people"][k[:1100]] = one

    ui, d = raw.get("ui") if isinstance(raw.get("ui"), dict) else {}, c["ui"]
    d["lang"] = _pick(ui.get("lang"), LANGS, "zh" if raw.get("version") == 1 else "")
    for k in ("sound", "music", "notify"):
        d[k] = _bool(ui.get(k), d[k])
    d["motion"], d["light"] = _pick(ui.get("motion"), ("full", "calm"), "full"), _pick(ui.get("light"), ("auto", "day", "night"), "auto")
    me = ui.get("me") if isinstance(ui.get("me"), dict) else {}
    d["me"] = {**_look(me, d["me"]), "name": "" if me.get("name") in ("You", "你") else _str(me.get("name"), 16), "color": _color(me.get("color"), d["me"]["color"])}
    return c


def saved_lang() -> str:
    """The language chosen in the office, for the command line. Empty: automatic."""
    raw = read_json(data_dir(make=False) / "config.json")
    return clean(raw)["ui"]["lang"] if raw else ""


class Config:
    def __init__(self, home: Path | None = None):
        self.home = home or data_dir()
        self.path = self.home / "config.json"
        self.lock = threading.RLock()
        self.notice = ""
        self.gen = 0
        raw = None
        if self.path.exists():
            raw = read_json(self.path)
            if raw is None:  # Broken: keep a copy, start from the defaults, and tell the user
                keep = self.path.with_name(f"config.broken-{int(time.time())}.json")
                self.path.replace(keep)
                self.notice = tr("The settings file could not be read. It was kept as {0}, and the defaults are used for now.", keep.name)
        self.data = clean(raw)

    def get(self) -> dict:
        with self.lock:
            return copy.deepcopy(self.data)

    def _save(self, c: dict) -> dict:
        self.data = clean(c)
        self.gen += 1
        write_json(self.path, self.data)
        return copy.deepcopy(self.data)

    def patch(self, p: dict) -> dict:
        """Changes only what is mentioned. agents, people and ui merge by name; projects merge by path."""
        if not isinstance(p, dict):
            raise ConfigError(tr("The settings have the wrong format."))
        with self.lock:
            c = copy.deepcopy(self.data)
            for k in ("onboarded", "discover", "quota", "limit", "editor"):
                if k in p:
                    c[k] = p[k]
            for k, v in (p.get("ui") or {}).items():
                c["ui"][k] = {**c["ui"]["me"], **v} if k == "me" and isinstance(v, dict) else v
            for k, v in (p.get("people") or {}).items():
                if v is None:
                    c["people"].pop(k, None)
                elif isinstance(v, dict):
                    c["people"][k] = {**c["people"].get(k, {}), **v}
            for k, v in (p.get("agents") or {}).items():
                if v is None:
                    if k in BUILTIN:
                        raise ConfigError(tr("The built-in agents cannot be removed, but you can switch them off."))
                    c["agents"].pop(k, None)
                elif isinstance(v, dict):
                    if k not in c["agents"]:
                        self._check_new_agent(k, v)
                    c["agents"][k] = {**c["agents"].get(k, {}), **v}
            for v in p.get("projects") or []:
                path = v.get("path") if isinstance(v, dict) else None
                if not path:
                    continue
                old = next((x for x in c["projects"] if x["path"] == path), None)
                if old:
                    old.update(v)
                else:
                    c["projects"].append(dict(v))
            if isinstance(p.get("order"), list):  # Order on the desk: the ones mentioned come first, the rest keep their order
                have = {x["path"]: x for x in c["projects"]}
                want = list(dict.fromkeys(x for x in p["order"] if isinstance(x, str)))
                c["projects"] = [have.get(x) or {"path": x} for x in want] + [v for k, v in have.items() if k not in want]
            return self._save(c)

    @staticmethod
    def _check_new_agent(k: str, v: dict) -> None:
        if not re.fullmatch(r"[a-z][a-z0-9-]{1,23}", k):
            raise ConfigError(tr("A short name starts with a lowercase letter and has 2 to 24 letters, digits or hyphens."))
        try:
            parts = shlex.split(str(v.get("command") or ""))
        except ValueError as e:
            raise ConfigError(tr("A quote in the start command is not closed.")) from e
        if not parts:
            raise ConfigError(tr("Enter a start command, for example gemini --acp."))

    def add_project(self, path: str) -> dict:
        p = Path(str(path or "")).expanduser()
        if not p.is_absolute():
            raise ConfigError(tr("Enter the full path."))
        if not p.is_dir():
            raise ConfigError(tr("This folder does not exist."))
        real = os.path.realpath(p)
        if real in ("/", os.path.realpath(Path.home())):
            raise ConfigError(tr("This folder is too large. Choose the folder of one project."))
        return self.patch({"projects": [{"path": real, "added": True, "hidden": False}]})

    def project(self, path: str) -> dict:
        with self.lock:
            return dict(next((x for x in self.data["projects"] if x["path"] == path), {}))
