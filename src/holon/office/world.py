"""Combines session records, work handed out, each project's .holon/ and the settings into one "world" that the page draws."""
from __future__ import annotations

import collections
import glob
import json
import os
import re
import time
from pathlib import Path

from ..i18n import tr
from ..ledger.store import Holon, HolonError
from . import editors
from .config import Config
from .jobs import Jobs
from .paths import read_json, write_json
from .quota import Quota
from .sessions import DAY, Session, Watcher, clip, plain, ts

OWNER = ("owner", "human", "负责人")  # a next step that starts like this waits for a person
SEATS = 4
TEMP = ("/private/tmp", "/private/var", "/tmp", "/var/folders")
SKIP = {"node_modules", "dist", "build", "out", "target", "vendor", "venv", "__pycache__", "test-results", "coverage", "DerivedData", "Pods"}


def phase(s: Session, now: float, live: bool = False) -> str:
    """work / ask waiting for you / done waiting for you to look / limit out of quota / stopped halfway / rest"""
    age = now - s.last
    if s.ask and (live or s.turn != "done" or age < 7 * DAY):
        return "ask"
    if any(h.state(now) == "run" for h in s.helpers):  # Not resting while helpers are still busy
        return "work"
    if live and s.turn == "run":
        return "work"
    if s.turn == "limit" and age < 6 * 3600:
        return "limit"
    if s.turn == "run":
        return "work" if age < 600 or (s.pending and age < 1800) else "stopped"
    if s.turn in ("stop", "fail") and age < DAY:
        return "stopped"
    return "done" if age < DAY else "rest"


def _who(s) -> tuple[str, str]:
    s = str(s or "")
    return next(((f, n) for k, f, n in (("codex", "codex", "Codex"), ("claude", "claude", "Claude"), ("antigravity", "agy", "Antigravity")) if k in s), ("you", tr("You")))


class World:
    def __init__(self, cfg: Config, watch: Watcher, jobs: Jobs, quota: Quota):
        self.cfg, self.watch, self.jobs, self.quota = cfg, watch, jobs, quota
        self._made: dict[str, tuple] = {}
        self.index: dict[str, dict[str, Session]] = {}  # project → session id → session
        # Looks and "seen" marks live here, not in the browser, so web page and editor show the same
        self.marks_path = cfg.home / "marks.json"
        m = read_json(self.marks_path) or {}
        self.faces, self.seen = ({k: v for k, v in (m.get(n) if isinstance(m.get(n), dict) else {}).items() if isinstance(v, (int, float))} for n in ("faces", "seen"))

    def _keep(self) -> None:
        write_json(self.marks_path, {"faces": self.faces, "seen": self.seen})

    def face(self, key: str, fam: str) -> int:
        """The look is fixed the first time someone is seen and never changes."""
        if key not in self.faces:
            self.faces[key] = sum(1 for k in list(self.faces) if re.sub(r"\d+$", "", k.rsplit("|", 1)[-1]) == fam)
            self._keep()
        return int(self.faces[key])

    def look_at(self, project: str, id: str) -> None:
        """The user has seen the result, so it may rest."""
        self.seen[f"{project}|{id}"] = time.time()
        self._keep()

    # ---- Grouping sessions by project

    def _sessions(self, now) -> list[tuple[Session, object]]:
        logs = {(s.family, s.sid): s for s in self.watch.scan(now)}
        out, on = [], {k for k, a in self.cfg.get()["agents"].items() if a["on"]}
        with self.jobs.lock:
            for j in self.jobs.items.values():
                key = (j.family, j.sid or j.id)
                log = logs.get(key)
                if log and not log.quiet:
                    j.logpath = j.logpath or log.path
                    log.ctx, log.title = j.s.ctx or log.ctx, log.title or j.s.title
                    if j.driver:  # Held by the office right now: the office knows the state, its own record knows the details
                        log.turn, log.ask = j.s.turn, j.s.ask
                    logs.pop(key)
                    out.append((log, j))
                else:
                    if log:
                        logs.pop(key)
                        j.s.title = log.title or j.s.title
                        if log.last > j.s.last + 60 and not j.driver:  # Used elsewhere later on
                            j.s.last, j.s.turn = log.last, log.turn
                    out.append((j.s, j))
        out += [(s, None) for s in logs.values()]
        return [(s, j) for s, j in out if s.family in on and s.cwd and s.last]

    def roots(self, now) -> dict[str, list]:
        c = self.cfg.get()
        added = [p["path"] for p in c["projects"] if p["added"] and os.path.isdir(p["path"])]
        home, roots = os.path.realpath(Path.home()), collections.defaultdict(list)
        for p in added:
            roots[p] = []
        for s, j in self._sessions(now):
            p = os.path.realpath(s.cwd)
            if p in roots:
                roots[p].append((s, j))
            elif p != home and p != "/" and not p.startswith(TEMP) and os.path.isdir(p):
                if c["discover"] or any(p.startswith(a + "/") for a in added):
                    roots[p].append((s, j))
        for p in sorted(roots, key=len, reverse=True):  # Subfolders belong to the project above, unless the user added them separately
            up = next((q for q in roots if q != p and p.startswith(q + "/")), None)
            if up and p not in added:
                roots[up] += roots.pop(p)
        return roots

    @staticmethod
    def seats(items: list) -> list[tuple[str, int, list]]:
        """Sessions open at the same time are different people; sessions that follow each other are the same person. Work handed out from the office remembers who it was, and that wins."""
        out = []
        for fam in dict.fromkeys(s.family for s, _ in items):
            seats: dict[int, list] = {}
            for s, j in sorted((x for x in items if x[0].family == fam), key=lambda x: x[0].start or x[0].last):
                m = re.search(r"\d+$", j.seat) if j and j.seat else None
                n = int(m[0]) - 1 if m else next((i for i in sorted(seats) if seats[i][-1][0].last < s.start), None)
                if n is None:
                    n = next(i for i in range(99) if i not in seats)
                if 0 <= n < 10:
                    seats.setdefault(n, []).append((s, j))
            for n, q in seats.items():
                q.sort(key=lambda x: (bool(x[1] and x[1].busy), x[0].last))
                out.append((fam, n, q))
        return out

    # ---- One room

    def made(self, root: str, now: float) -> list:
        """Files that really changed in the past week. Looks only at names and times, never at the content; stops at a time limit in huge projects."""
        old = self._made.get(root)
        if old and now - old[0] < 20:
            return old[1]
        found, todo, stop = [], [root], time.time() + 0.35
        while todo and time.time() < stop:
            try:
                it = list(os.scandir(todo.pop()))
            except OSError:
                continue
            for e in it:
                if e.name.startswith(".") or e.name.endswith((".pyc", ".log", ".lock", ".tmp")):
                    continue
                try:
                    if e.is_dir(follow_symlinks=False):
                        if e.name not in SKIP:
                            todo.append(e.path)
                    elif now - (m := e.stat(follow_symlinks=False).st_mtime) < 7 * DAY:
                        found.append((m, e.path))
                except OSError:
                    continue
        self._made[root] = (now, sorted(found, reverse=True)[:14])
        return self._made[root][1]

    @staticmethod
    def holon(root: str) -> dict | None:
        """Only projects with a ledger have goals, decisions, boundaries and discussions."""
        try:
            h = Holon(root)
            goals, decs, briefs = h.goals(), h.decisions(), h.briefs("open")
            rules = h.boundaries()
        except (HolonError, OSError, ValueError, KeyError):
            return None
        cards = []
        for g in goals:
            f, n = _who(g.get("updated_by"))
            nx = g["_sections"].get("next", "")
            cards.append({"id": g["id"], "t": g.get("title", ""), "col": {"todo": 0, "done": 2, "dropped": 2}.get(g.get("status"), 1), "f": f, "who": n, "at": ts(g.get("updated_at")),
                          "now": plain(g["_sections"].get("now", "")), "next": plain(nx), "wait": nx.lower().startswith(OWNER) and g.get("status") not in ("done", "dropped"), "stuck": g.get("status") == "blocked"})
        pend = []
        for b in briefs:
            f, n = _who(b.get("raised_by"))
            x = b["_sections"]
            pend.append({"kind": "brief", "id": b["id"], "t": b.get("title", ""), "body": plain(x.get("question", "")), "why": plain(x.get("recommendation", "")), "alt": plain(x.get("options", "")), "f": f, "who": n, "at": ts(b.get("raised_at"))})
        for d in decs:
            if d.get("status") == "proposed":
                f, n = _who(d.get("proposed_by"))
                x = d["_sections"]
                pend.append({"kind": "decision", "id": d["id"], "t": d.get("title", ""), "body": plain(x.get("decision", "")), "why": plain(x.get("why", "")), "alt": plain(x.get("alternatives", "")), "f": f, "who": n, "at": ts(d.get("proposed_at"))})
        pend.sort(key=lambda x: (x["kind"] != "brief", -x["at"]))
        talks = []
        for f in glob.glob(glob.escape(str(h.dir / "rooms")) + "/*.json"):
            try:
                r = json.loads(Path(f).read_text("utf-8"))
            except (OSError, ValueError):
                continue
            msgs = []
            for m in r.get("messages") or []:
                text = m.get("text") or " ".join(b.get("text", "") for b in m.get("blocks") or [] if b.get("t") == "text")
                if text.strip():
                    fam, n = _who(m.get("agent")) if m.get("agent") else ("you", tr("You"))
                    msgs.append({"f": fam, "who": n, "t": plain(text, 700), "at": ts(m.get("at"))})
            if msgs:
                gid = os.path.basename(f)[:-5]
                talks.append({"t": next((c["t"] for c in cards if c["id"] == gid), tr("Lobby")), "at": msgs[-1]["at"], "msgs": msgs[-12:]})
        return {"cards": cards, "pend": pend, "talks": sorted(talks, key=lambda x: -x["at"]), "rules": rules,
                "decided": [{"id": d["id"], "t": d.get("title", "")} for d in decs if d.get("status") == "confirmed"]}

    def room(self, root: str, items: list, c: dict, now: float) -> dict:
        pc = next((p for p in c["projects"] if p["path"] == root), {})
        ed = pc.get("editor") or c["editor"]
        members = self.seats(items)
        newest = max((q[-1][0].last for _, _, q in members), default=0)
        agents, self.index[root] = [], {s.sid: s for s, _ in items}
        for fam, n, q in members:
            s, j = q[-1]
            if now - s.last > 14 * DAY and s.last < newest and not (j and j.driver):
                continue
            a, id = c["agents"][fam], f"{fam}{n + 1}"
            person = c["people"].get(f"{root}|{id}", {})
            live = bool(j and j.driver)
            wait = now - max((t for _, t in s.pending.values()), default=now)
            if j and not j.driver:  # The office has closed its program, so background helpers stopped too
                for h in s.helpers:
                    h.cut = max(h.cut, j.s.last + 5)
            state = phase(s, now, live)
            if j:
                j.kids = sum(h.state(now) == "run" for h in s.helpers)
            if state == "done" and self.seen.get(f"{root}|{id}", 0) >= s.last:
                state = "rest"
            agents.append({
                "id": id, "face": self.face(f"{root}|{id}", fam), "family": fam, "sid": s.sid, "name": person.get("name") or a["label"] + " " + tr("ABCDEFGHIJ")[n], "look": person.get("look") or None, "color": a["color"],
                "title": clip(s.title, 40) or tr("Untitled conversation"), "state": state, "turn": s.turn, "hold": round(wait) if s.turn == "run" and wait > 90 and not live and not any(h.state(now) == "run" for h in s.helpers) else 0,
                "last": s.last, "since": s.since, "steps": s.steps, "said": plain(s.said), "told": s.told, "ask": s.ask, "todo": s.todo, "helpers": [h.view(now) for h in s.helpers][-8:], "ctx": s.ctx,
                "acts": [{k: v for k, v in x.items() if k != "id"} for x in list(s.acts)[-12:]], "shifts": len(q), "thin": s.quiet and not j, "job": j.view() if j else None, "open": bool(s.path and not s.quiet), "stuck": bool(j and j.note and j.note["level"] == "retry" and now - j.note["at"] < 20),
            })
        rank = {"ask": 0, "work": 1, "limit": 2, "stopped": 3, "done": 3, "rest": 5}
        agents.sort(key=lambda a: (rank[a["state"]], -a["last"]))
        h = self.holon(root)
        by = {f: (fam, id) for fam, n, q in members for id in [f"{fam}{n + 1}"] for s, _ in q for f in s.files}
        names = {a["id"]: a["name"] for a in agents}
        rack = [{"p": os.path.relpath(f, root), "at": t, "who": names.get(by[f][1], "") if f in by else "", "by": by[f][1] if f in by else "", "f": by[f][0] if f in by else ""} for t, f in self.made(root, now)]
        if h:
            cards = h["cards"]
        else:
            cards = [{"id": s.sid, "t": clip(s.title, 40), "col": 0 if st in ("work", "ask", "limit") else 1 if st in ("stopped", "done") else 2, "f": s.family, "who": c["agents"][s.family]["label"], "at": s.last,
                      "now": plain(s.said, 500), "next": ""} for s, j in sorted(items, key=lambda x: -x[0].last)[:12] for st in [phase(s, now, bool(j and j.driver))] if s.title]
        doing = sorted((x for x in cards if x["col"] == 1), key=lambda x: -x["at"]) if h else cards
        line = {"t": doing[0]["t"], "next": doing[0]["next"]} if doing else {"t": agents[0]["title"] if agents else tr("Not started"), "next": ""}
        return {"id": root, "name": pc.get("name") or os.path.basename(root), "path": root.replace(str(Path.home()), "~"), "theme": pc.get("theme"), "added": pc.get("added", False), "editor": ed,
                "born": min((s.start or s.last for s, _ in items), default=now), "last": newest, "holon": bool(h), "line": line, "agents": agents, "seats": SEATS, "sessions": len(items),
                "cards": cards, "pend": h["pend"] if h else [], "talks": h["talks"] if h else [], "rules": h["rules"] if h else [], "decided": h["decided"] if h else [], "rack": rack}

    def collect(self) -> dict:
        now, c = time.time(), self.cfg.get()
        conf = {p["path"]: p for p in c["projects"]}
        roots = {r: i for r, i in self.roots(now).items() if not conf.get(r, {}).get("hidden")}
        order = {p["path"]: n for n, p in enumerate(c["projects"])}
        last = {r: max((s.last for s, _ in i), default=0) for r, i in roots.items()}
        on = [r for r in roots if conf.get(r, {}).get("added") or now - last[r] < 21 * DAY]
        on = on or sorted(roots, key=lambda r: -last[r])[:3]
        born = {r: min((s.start or s.last for s, _ in roots[r]), default=now) for r in on}
        on.sort(key=lambda r: (order.get(r, 999), born[r]))
        agents = {k: {"label": a["label"], "color": a["color"], "on": a["on"], "mode": a["mode"], "kind": a["kind"]} for k, a in c["agents"].items()}
        return {"live": True, "now": now, "agents": agents, "crew": self.quota.crew, "projects": [self.room(r, roots[r], c, now) for r in on],
                "away": [conf.get(r, {}).get("name") or os.path.basename(r) for r in roots if r not in on]}

    def listing(self) -> list[dict]:
        """For the settings: every project found on this computer, including hidden ones."""
        now, c = time.time(), self.cfg.get()
        conf, roots = {p["path"]: p for p in c["projects"]}, self.roots(now)
        rows = [{"path": r, "name": conf.get(r, {}).get("name") or os.path.basename(r), "folder": r.replace(str(Path.home()), "~"), "last": max((s.last for s, _ in i), default=0), "families": sorted({s.family for s, _ in i}),
                 "sessions": len(i), "hidden": conf.get(r, {}).get("hidden", False), "added": conf.get(r, {}).get("added", False), "editor": conf.get(r, {}).get("editor", ""), "theme": conf.get(r, {}).get("theme"),
                 "holon": os.path.isdir(os.path.join(r, ".holon")), "missing": False} for r, i in roots.items()]
        rows += [{"path": p["path"], "name": p["name"] or os.path.basename(p["path"]), "folder": p["path"].replace(str(Path.home()), "~"), "last": 0, "families": [], "sessions": 0, "hidden": p["hidden"], "added": p["added"],
                  "editor": p["editor"], "theme": p["theme"], "holon": False, "missing": True} for p in c["projects"] if p["added"] and p["path"] not in roots]
        # Same order as on the desk
        order = {p["path"]: n for n, p in enumerate(c["projects"])}
        born = {r: min((s.start or s.last for s, _ in i), default=now) for r, i in roots.items()}
        return sorted(rows, key=lambda r: (r["hidden"], order.get(r["path"], 999), born.get(r["path"], now)))

    # ---- On request

    def find(self, project: str, sid: str) -> Session | None:
        return self.index.get(project, {}).get(sid)

    def archive(self, project: str) -> list[dict]:
        """The filing cabinet: all recent sessions of this project."""
        c, now = self.cfg.get(), time.time()
        return [{"sid": s.sid, "family": s.family, "label": c["agents"][s.family]["label"], "title": clip(s.title, 60) or tr("Untitled conversation"), "last": s.last, "said": plain(s.said, 160), "state": phase(s, now, bool(self.jobs.by_sid(s.family, s.sid) and self.jobs.by_sid(s.family, s.sid).driver))}
                for s in sorted(self.index.get(project, {}).values(), key=lambda s: -s.last)][:60]

    def rewind(self, hours: float = 24) -> dict:
        """Who did what, and when, during this period."""
        now, out = time.time(), {}
        start, c = now - hours * 3600, self.cfg.get()
        conf = {p["path"]: p for p in c["projects"]}
        for root, items in self.roots(now).items():
            if conf.get(root, {}).get("hidden"):
                continue
            for fam, n, q in self.seats(items):
                log = []
                for s, _ in q:
                    try:
                        if not s.path or os.path.getmtime(s.path) < start:
                            continue
                        r = Session(fam, "", s.path, root, start=1)
                        r.log, r.pos = [], max(0, os.path.getsize(s.path) - 160_000_000)
                        r.refresh()
                        log += [e for e in r.log if e[0] >= start]
                    except OSError:
                        continue
                if log:
                    out.setdefault(root, {})[f"{fam}{n + 1}"] = sorted(log)[-600:]
        return {"from": start, "to": now, "log": out}

    def link(self, project: str, sid: str) -> tuple[str, str]:
        s = self.find(project, sid)
        ed = self.cfg.project(project).get("editor") or self.cfg.get()["editor"]
        return ed, editors.session_url(ed, s.family if s else "", sid)
