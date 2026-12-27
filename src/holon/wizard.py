"""The first run, in a terminal: see which agents are here, install or sign in to the ones you want,
start the ledger, connect. Every change is listed first, and one Enter approves the list."""
from __future__ import annotations

import os
import sys
import threading
import time
from pathlib import Path

from .agents import catalog, connect, setup
from .agents.catalog import VENDORS
from .i18n import tr
from .ledger.store import Holon

COLOR = sys.stdout.isatty() and not os.environ.get("NO_COLOR") and os.environ.get("TERM") != "dumb"


def paint(code: str, s: str) -> str:
    return f"\x1b[{code}m{s}\x1b[0m" if COLOR else s


def bold(s): return paint("1", s)
def dim(s): return paint("2", s)
def good(s): return paint("32", s)
def warn(s): return paint("33", s)


def wide(s: str) -> int:
    """Columns a text takes in a terminal; Chinese characters take two."""
    import unicodedata
    return sum(2 if unicodedata.east_asian_width(c) in "WF" else 1 for c in s)


def pad(s: str, n: int) -> str:
    return s + " " * max(0, n - wide(s))


def say(s: str = "") -> None:
    print(s, flush=True)


def home_short(p) -> str:
    s, h = str(p), str(Path.home())
    return "~" + s[len(h):] if s == h or s.startswith(h + os.sep) else s


def ask(question: str) -> str:
    """What the person typed. "n" when nobody is there to answer, so nothing ever happens without a yes."""
    try:
        return input(question + " ").strip()
    except EOFError:
        say()
        return "n"


def yes(question: str, default: bool = True) -> bool:
    a = ask(f"{question} {dim('[Y/n]' if default else '[y/N]')}").lower()
    return default if not a else a[0] in "y是好"


# ---------------------------------------------------------------- Agents

def table(rows: list[dict]) -> None:
    w = max(wide(r["label"]) for r in rows) + 2
    for r in rows:
        if not r["bin"]:
            say(f"  {dim('–')} {pad(r['label'], w)}{dim(tr('not installed'))}")
            continue
        state = {True: good(tr("signed in")), False: warn(tr("not signed in")), None: dim(tr("sign-in unknown"))}[r["signed_in"]]
        say(f"  {good('✓')} {pad(r['label'], w)}{state}  {dim(' · '.join(x for x in (r['version'], r['from']) if x))}")


class Clock:
    """A line that counts the seconds. Some installers print nothing for minutes while they download."""

    def __enter__(self):
        self.start, self.stop, self.lock = time.time(), threading.Event(), threading.Lock()
        if COLOR:
            threading.Thread(target=self._tick, daemon=True).start()
        return self

    def __exit__(self, *_):
        with self.lock:
            self.stop.set()
            self._clear()

    def _clear(self) -> None:
        if COLOR:
            print("\r\x1b[K", end="", flush=True)

    def _tick(self) -> None:
        while not self.stop.wait(1):
            with self.lock:
                if not self.stop.is_set():
                    n = int(time.time() - self.start)
                    print(f"\r  {dim(tr('downloading and installing, {0}', f'{n // 60}:{n % 60:02d}'))}\x1b[K", end="", flush=True)

    def line(self, s: str) -> None:
        with self.lock:
            self._clear()
            say("  " + dim(s[:150]))


def install(kinds: list[str]) -> None:
    for k in kinds:
        say(f"\n{bold(tr('Installing {0}', VENDORS[k].label))}  {dim(catalog.install_text(k))}")
        with Clock() as clock:
            ok = setup.install(k, lambda s, c=clock: c.line(s))
        if ok:
            say("  " + good(tr("{0} is installed.", VENDORS[k].label)))
        else:
            say("  " + warn(tr("That did not work.")) + " " + (tr("You can try this instead: {0}", catalog.npm_text(k)) if VENDORS[k].npm else tr("See {0}", VENDORS[k].docs)))


def choose(rows: list[dict]) -> list[str]:
    """Which missing programs to install. Nothing is chosen by default when at least one is there already."""
    gone = [r["id"] for r in rows if not r["bin"]]
    if not gone:
        return []
    none = len(gone) == len(rows)
    say("\n" + (bold(tr("Holon needs at least one of these. Which one do you use?")) if none else tr("Install another one? One is enough, more can come later.")))
    for i, k in enumerate(gone, 1):
        say(f"  {i}  {pad(VENDORS[k].label, 14)}{dim(catalog.install_text(k))}")
    say(dim("  " + tr("These are the vendors' own installers. They install into your home folder and may add it to your shell's PATH.")))
    a = ask(tr("Numbers, or Enter for none:"))
    return [gone[int(x) - 1] for x in dict.fromkeys(a.replace(",", " ").split()) if x.isdigit() and 0 < int(x) <= len(gone)]


def sign_in(rows: list[dict]) -> None:
    for r in rows:
        if r["bin"] and r["signed_in"] is False and yes("\n" + tr("{0} is not signed in. Sign in now? Its own program opens your browser.", r["label"])):
            say(good(tr("Signed in.")) if setup.login_here(r["id"]) else warn(tr("Not signed in yet. You can do it later with: holon setup {0}", r["id"])))


def agents(named: list[str] | None = None, talk: bool = True) -> list[dict]:
    """Shows the agents on this computer and helps with what is missing. named: install exactly these."""
    rows = catalog.survey()
    if talk:
        say("\n" + bold(tr("Agents on this computer")))
    table(rows)
    todo = [k for k in named if not next(r for r in rows if r["id"] == k)["bin"]] if named is not None else choose(rows) if talk else []
    if todo:
        install(todo)
        rows = catalog.survey()
    if talk:
        sign_in([r for r in rows if named is None or not named or r["id"] in named])
    return rows


# ---------------------------------------------------------------- Project

VERB = {"create": "Create", "edit": "Edit", "run": "Run", "delete": "Delete"}


def show(steps: list[connect.Step]) -> None:
    w = max(wide(tr(VERB[s.what])) for s in steps) + 2
    for s in steps:
        say(f"  {pad(tr(VERB[s.what]), w)}{s.where}" + (f"\n  {' ' * w}{dim(s.why)}" if s.why else ""))


def approve(steps: list[connect.Step], question: str) -> bool:
    while True:
        a = ask(f"\n{question} {dim(tr('[Enter = yes, n = no, ? = show the changes]'))}").lower()
        if a != "?":
            return not a or a[0] in "y是好"
        for s in steps:
            if s.preview:
                say(f"\n{bold(s.where)}")
                for line in s.preview.splitlines()[:80]:
                    say("  " + (good(line) if line.startswith("+") else warn(line) if line.startswith("-") else dim(line)))


def run(steps: list[connect.Step]) -> bool:
    bad = connect.apply(steps, lambda s, e: say(f"  {warn('!') if e else good('✓')} {s.where}" + (f"  {warn(e)}" if e else "")))
    return not bad


def project(root: Path, rows: list[dict], *, ok: bool = False, title: str = "", share: bool = False, private: bool = False, only: list[str] | None = None) -> Holon | None:
    """Starts a ledger in this folder if there is none, and connects the agents that are installed. ok: do not ask."""
    kinds = only if only is not None else [r["id"] for r in rows if r["bin"]]
    steps = connect.prepare(root, kinds, title, share, private)
    if not steps:
        say("\n" + good(tr("This project is ready.")))
        return Holon(root)
    say("\n" + bold(tr("Set up this project")) + "  " + dim(home_short(root)))
    show(steps)
    if not ok and not approve(steps, tr("Go ahead?")):
        say(tr("Nothing was changed."))
        return None
    fine = run(steps)
    h = Holon(root)
    say("\n" + (good(tr("Done.")) if fine else warn(tr("Most of it is done; the lines marked ! need another look. Run `holon connect` to try again."))))
    if kinds:
        say(tr("Start your agent in this folder as usual. It reads the ledger first and writes back before it finishes."))
    return h

