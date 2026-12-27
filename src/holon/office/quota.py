"""Hours left. Percentages come from each vendor's own program, without sending a message or using quota; hours are derived from recent use and left out when there is too little data."""
from __future__ import annotations

import collections
import json
import os
import re
import select
import subprocess
import tempfile
import threading
import time

from ..i18n import tr
from .config import BUILTIN, Config
from .drivers import clean_env, find
from .sessions import DAY, Watcher, query, ts

STAMP = re.compile(rb'"timestamp":"(\d{4}-\d\d-\d\dT\d\d:\d\d)')
RATE = re.compile(rb'"primary":\{[^}]*\}')
EVERY, FRESH = 300, 45


def _run(cmd: list[str], timeout: float) -> str:
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, cwd=tempfile.gettempdir(), env=clean_env()).stdout


class Quota:
    def __init__(self, cfg: Config, watcher: Watcher, publish=lambda: None):
        self.cfg, self.watch, self.publish = cfg, watcher, publish
        self.crew: dict[str, dict] = {}
        self.problem: dict[str, str] = {}
        self.asked, self.wanted, self.minutes, self.old = 0.0, 0.0, {}, set()
        self.stop = threading.Event()

    # ---- How to ask each vendor

    def claude(self, b):
        if b not in self.old:
            out = json.loads(_run([b, "-p", "/usage", "--output-format", "json", "--no-session-persistence", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}'], 40))
            if out.get("local_command") != "usage":
                self.old.add(b)  # Older versions do not know this command and would treat it as a normal message, so stop asking
        d = json.loads((self.watch.home / ".claude.json").read_text("utf-8"))["cachedUsageUtilization"]
        u = d["utilization"]

        def win(k):
            return {"left": 1 - (u[k].get("utilization_precise") or u[k]["utilization"]) / 100, "reset": ts(u[k]["resets_at"])} if u.get(k) else None
        return {"shift": win("five_hour"), "week": win("seven_day"), "at": d["fetchedAtMs"] / 1000}

    def codex(self, b):
        p = subprocess.Popen([b, "app-server"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=clean_env(), cwd=tempfile.gettempdir())
        end, buf = time.time() + 20, b""

        def send(o):
            p.stdin.write(json.dumps({"jsonrpc": "2.0", **o}).encode() + b"\n")
            p.stdin.flush()
        try:
            send({"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "holon-office", "version": "1"}}})
            while time.time() < end:
                if not select.select([p.stdout], [], [], 1)[0]:
                    continue
                chunk = os.read(p.stdout.fileno(), 65536)
                if not chunk:
                    break
                buf += chunk
                *lines, buf = buf.split(b"\n")
                for line in lines:
                    d = json.loads(line or b"{}")
                    if d.get("id") == 1:
                        send({"method": "initialized"})
                        send({"id": 2, "method": "account/rateLimits/read"})
                    elif d.get("id") == 2:
                        out = {"shift": None, "week": None, "at": time.time()}
                        for w in (d["result"]["rateLimits"].get(k) for k in ("primary", "secondary")):
                            if w:
                                out["shift" if (w.get("windowDurationMins") or 0) <= 360 else "week"] = {"left": 1 - w["usedPercent"] / 100, "reset": w.get("resetsAt") or 0}
                        return out
        finally:
            p.terminate()
            p.wait(5)
        raise OSError(tr("no answer"))

    def agy(self, b):
        g = json.loads(_run([b, "usage", "--json"], 30))["command"]["data"]["groups"][0]
        out = {"shift": None, "week": None, "at": time.time()}
        for w in g["buckets"]:
            out["shift" if w["window"] == "5h" else "week"] = {"left": w.get("remaining_fraction", 1), "reset": ts(w.get("reset_time"))}
        return out

    # ---- Converting to hours

    def _minutes(self, path):
        """The minutes in which this session was active; Codex records also hold the percentage used at that time. Reads only what was added."""
        pos, mins, pct = self.minutes.get(path, (0, set(), []))
        if os.path.getsize(path) > pos:
            with open(path, "rb") as f:
                f.seek(pos)
                for line in f:
                    if not line.endswith(b"\n"):
                        break
                    pos += len(line)
                    m = STAMP.search(line, 0, 4000) or STAMP.search(line, max(0, len(line) - 600))
                    if not m:
                        continue
                    t = int(ts(m[1].decode() + ":00+00:00") // 60)
                    mins.add(t)
                    r = RATE.search(line) if b'"rate_limits"' in line[:6000] else None
                    if r:
                        w = json.loads(r[0][10:])
                        if w.get("used_percent") is not None:
                            pct.append((t, w["used_percent"], round((w.get("resets_at") or 0) / 7200)))
            self.minutes[path] = (pos, mins, pct)
        return mins, pct

    @staticmethod
    def worked(mins, since=0, until=9e9) -> float:
        """Hours of real work: gaps of more than 5 minutes do not count."""
        total, last = 0, None
        for t in sorted(m for m in mins if since <= m * 60 <= until):
            total += 1 if last is None or t - last > 5 else t - last
            last = t
        return total / 60

    def refresh(self) -> None:
        now, c = time.time(), self.cfg.get()
        self.crew = {k: v for k, v in self.crew.items() if c["agents"][k]["on"] and c["quota"]}
        if not c["quota"]:
            return
        for fam in BUILTIN:
            a = c["agents"][fam]
            b = find(fam, a) if a["on"] else None
            if not b:
                continue
            try:
                q = getattr(self, fam)(b)
                self.problem.pop(fam, None)
            except (OSError, ValueError, KeyError, TypeError, IndexError, subprocess.SubprocessError) as e:
                self.problem[fam] = f"{type(e).__name__}"
                old = self.crew.get(fam)
                if not old:
                    continue
                q = {k: old[k] for k in ("shift", "week", "at")}
            for w in ("shift", "week"):
                if q[w] and q[w]["reset"] and q[w]["reset"] < now:
                    q[w] = {"left": 1, "reset": 0}
            self.crew[fam] = self._estimate(fam, a["label"], q, now)
            self.publish()

    def _estimate(self, fam, label, q, now) -> dict:
        week, shift = q["week"], q["shift"]
        begin = week["reset"] - 7 * DAY if week and week["reset"] else now - 7 * DAY
        files = [(s.path, os.path.realpath(s.cwd)) for s in list(self.watch.items.values()) if s.family == fam and s.path and s.cwd]
        if fam == "codex":  # Old sessions that are not on the page count too
            have = {f for f, _ in files}
            files += [(r["rollout_path"], os.path.realpath(r["cwd"])) for r in query(self.watch.home / ".codex" / "state_5.sqlite", "select rollout_path, cwd from threads")
                      if str(r["rollout_path"]) not in have and os.path.exists(str(r["rollout_path"]))]
        every, where, hist = set(), collections.defaultdict(set), []
        for path, cwd in files:
            try:
                m, pct = self._minutes(path)
            except (OSError, ValueError):
                continue
            every |= m
            hist += pct
            where[cwd] |= m
        rate = tight = None
        if fam == "claude" and week:
            h, used = self.worked(every, begin, q["at"]), (1 - week["left"]) * 100
            rate = used / h if h > 0.5 and used >= 2 else None
        if fam == "codex":  # Average over the past few windows
            used = hours = 0.0
            for k in {x[2] for x in hist}:
                e = sorted(x for x in hist if x[2] == k)
                h = self.worked(every, e[0][0] * 60, e[-1][0] * 60)
                if h >= 1:
                    used, hours = used + max(x[1] for x in e) - min(x[1] for x in e), hours + h
            rate = used / hours if hours and used > 5 else None
        if fam == "claude" and shift and shift["reset"]:  # Whether this shift runs out first
            h, used, until = self.worked(every, shift["reset"] - 5 * 3600, q["at"]), (1 - shift["left"]) * 100, (shift["reset"] - now) / 3600
            if h > 0.5 and used > 5 and shift["left"] * 100 * h / used < until * 0.8:
                tight = shift["left"] * 100 * h / used
        by = sorted(((os.path.basename(p), self.worked(m, begin)) for p, m in where.items() if not p.startswith(("/private/tmp", "/tmp", "/private/var"))), key=lambda x: -x[1])
        ws = [w["left"] for w in (shift, week) if w]
        return {**q, "name": label, "left": min(ws) if ws else None, "rate": rate, "hours": week["left"] * 100 / rate if rate and week else None, "tight": tight,
                "by": [{"name": n, "h": round(h, 2)} for n, h in by if h > 0.02][:6]}

    # ---- Ask every 5 minutes while someone is watching

    def loop(self) -> None:
        while not self.stop.wait(1):
            now = time.time()
            if now - self.wanted < FRESH and now - self.asked > EVERY:
                self.asked = now
                try:
                    self.refresh()
                except Exception as e:  # A failure here must not affect anything else
                    self.problem["*"] = f"{type(e).__name__}: {e}"
