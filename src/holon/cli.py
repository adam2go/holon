"""The command line, for people. Confirming decisions and answering questions happens here, in the office,
or in a dialog of the agent's client; never through an agent."""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from . import __version__, i18n
from .i18n import tr
from .ledger.store import GOAL_STATUS, Holon, HolonError

HUMAN = os.environ.get("HOLON_HUMAN", "human")
ALIAS = {"antigravity": "agy", "claude-code": "claude"}


def _agents(text: str | None) -> list[str] | None:
    from .agents.catalog import VENDORS
    if text is None:
        return None
    out = [ALIAS.get(x, x) for x in text.lower().replace(",", " ").split()]
    if bad := [x for x in out if x not in VENDORS]:
        raise HolonError(tr("Unknown agent: {0}. Known: {1}.", ", ".join(bad), ", ".join(VENDORS)))
    return out


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="holon", description=tr("A shared ledger for your coding agents, and an office to watch them work in. Run it without a command to begin."))
    p.add_argument("--dir", help=tr("project folder (default: look upwards from here)"))
    p.add_argument("--version", action="version", version=f"holon {__version__}")
    sub = p.add_subparsers(dest="cmd", metavar="command", title=tr("commands"))

    def add(name, text, **kw):
        return sub.add_parser(name, help=text, description=text, **kw)
    s = add("init", tr("start a ledger in this folder and connect your agents"))
    s.add_argument("-y", "--yes", action="store_true", help=tr("do not ask"))
    s.add_argument("--title", default="", help=tr("name of the project (default: the folder's name)"))
    s.add_argument("--agents", help=tr("connect only these, e.g. claude,codex (default: all that are installed)"))
    s.add_argument("--share", action="store_true", help=tr("also write .mcp.json, so teammates are connected after cloning"))
    s.add_argument("--private", action="store_true", help=tr("leave no trace in the project's git"))
    s = add("setup", tr("install agents and sign in"))
    s.add_argument("agents", nargs="*", help="claude, codex, agy")
    s = add("connect", tr("connect agents to this project's ledger"))
    s.add_argument("agents", nargs="*", help="claude, codex, agy")
    s.add_argument("-y", "--yes", action="store_true", help=tr("do not ask"))
    s.add_argument("--share", action="store_true", help=tr("also write .mcp.json, so teammates are connected after cloning"))
    s = add("remove", tr("take Holon out of this project again; the ledger itself stays"))
    s.add_argument("-y", "--yes", action="store_true", help=tr("do not ask"))
    add("doctor", tr("check that everything works"))

    s = add("office", tr("open the office in your browser"))
    s.add_argument("action", nargs="?", choices=["open", "status", "stop"], default="open")
    s.add_argument("--port", type=int, default=4320)
    s.add_argument("--no-open", action="store_true", help=tr("do not open the browser"))
    s.add_argument("--project", default="", help=tr("go straight to this project's room"))

    add("status", tr("the project brief, exactly as agents see it"))
    add("pending", tr("proposals and questions waiting for you"))
    s = add("show", tr("one record in full"))
    s.add_argument("id")
    for name, text in (("confirm", tr("confirm a proposal")), ("reject", tr("reject a proposal"))):
        s = add(name, text)
        s.add_argument("id")
        s.add_argument("-m", "--note", default="")
    s = add("answer", tr("answer a question"))
    s.add_argument("id")
    s.add_argument("text")
    s = add("goal", tr("add or update a goal"))
    s.add_argument("id", nargs="?")
    for k in ("--title", "--now", "--next", "--parent"):
        s.add_argument(k)
    s.add_argument("--status", choices=GOAL_STATUS)
    s = add("trace", tr("the activity log"))
    s.add_argument("-n", type=int, default=30)
    add("sync", tr("update AGENTS.md after editing the intent, boundaries or rules"))
    add("mcp", tr("the MCP server (started by agents, not by you)"))
    return p


def main(argv=None) -> int:
    for s in (sys.stdout, sys.stderr):  # Windows pipes default to an old character set and would crash on "→"
        if sys.platform == "win32" and hasattr(s, "reconfigure"):
            s.reconfigure(encoding="utf-8", errors="replace")
    if "mcp" not in (argv or sys.argv[1:])[:3]:  # agents start this one often, so keep it quick
        _language()
    args = parser().parse_args(argv)
    if args.dir:
        args.dir = os.path.abspath(os.path.expanduser(args.dir))
    try:
        return _run(args) or 0
    except HolonError as e:
        print(f"holon: {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print()
        return 130


def _language() -> None:
    from .office.config import saved_lang
    i18n.use(saved_lang())


def _here(args) -> Path:
    """The project folder: the ledger above us, else the git repository, else this folder."""
    if args.dir:
        return Path(args.dir)
    try:
        return Holon.find().root
    except HolonError:
        cwd = Path.cwd()
        return next((d for d in (cwd, *cwd.parents) if (d / ".git").exists() and d != Path.home()), cwd)


def _is_project(p: Path) -> bool:
    return p.resolve() not in (Path.home().resolve(), Path(p.anchor))


def _run(args) -> int | None:
    from . import wizard
    c = args.cmd
    if c == "mcp":
        return _mcp(args)
    if c == "office":
        return _office(args)
    if c == "doctor":
        return _doctor(args)
    if c == "setup":
        wizard.agents(_agents(" ".join(args.agents)) if args.agents else None)
        return 0
    if c is None:
        return _begin(args)
    if c == "init":
        root = Path(args.dir) if args.dir else Path.cwd()
        if not _is_project(root):
            raise HolonError(tr("This is your home folder. Go to a project folder first."))
        rows = wizard.agents([] if args.yes else None, talk=not args.yes)
        return 0 if wizard.project(root, rows, ok=args.yes, title=args.title, share=args.share, private=args.private, only=_agents(args.agents)) else 1

    h = Holon(args.dir) if args.dir else Holon.find()
    if c == "connect":
        only = _agents(" ".join(args.agents)) if args.agents else None
        return 0 if wizard.project(h.root, [] if only else wizard.catalog.survey(), ok=args.yes, share=args.share, only=only) else 1
    if c == "remove":
        return _remove(h, args.yes)
    from .ledger.brief import render_brief, render_pending, render_record
    if c == "status":
        print(render_brief(h))
    elif c == "pending":
        print(render_pending(h))
    elif c == "show":
        print(render_record(h.get(args.id)))
    elif c in ("confirm", "reject"):
        d = h.decide(args.id, c == "confirm", HUMAN, args.note)
        print(f"{d['id']} \"{d.get('title', '')}\" → {d.get('status')}")
    elif c == "answer":
        print(tr("{0} is answered.", h.answer(args.id, HUMAN, args.text)["id"]))
    elif c == "goal":
        g = h.update_goal(HUMAN, id=args.id, title=args.title, status=args.status, now_text=args.now, next_text=args.next, parent=args.parent)
        print(f"{g['id']} \"{g.get('title', '')}\" → {g.get('status')}")
    elif c == "trace":
        for t in h.trace(args.n):
            print(f"{t.get('at', '')[:16].replace('T', ' ')}  {t.get('actor', '?'):<24} {t.get('target', ''):<6} {t.get('summary', '')}")
    elif c == "sync":
        from .agents.connect import sync
        print(tr("Updated: {0}", ", ".join(sync(h)) or tr("nothing, everything is current")))
    return 0


def _begin(args) -> int:
    """`holon` on its own: the guide on the first run, the office afterwards."""
    from . import wizard
    root = _here(args)
    known = (root / ".holon").is_dir()
    if not sys.stdin.isatty() and not known:
        parser().print_help()
        return 0
    if not known:
        print(wizard.bold("Holon") + "  " + tr("A shared ledger for your coding agents, and an office to watch them work in."))
        rows = wizard.agents()
        if not _is_project(root):
            print("\n" + tr("This is your home folder, so there is no project to set up here. Run `holon` again inside a project."))
        elif wizard.project(root, rows) is None:
            return 0
        if not wizard.yes("\n" + tr("Open the office now?")):
            print(tr("Later: run `holon` here."))
            return 0
    from .office import server
    return server.serve(project=os.path.realpath(root) if (root / ".holon").is_dir() else "")


def _remove(h: Holon, ok: bool) -> int:
    from . import wizard
    from .agents import connect
    steps = connect.removal(h)
    if not steps:
        print(tr("Holon is not connected to this project."))
        return 0
    wizard.show(steps)
    if not ok and not wizard.approve(steps, tr("Take these out?")):
        return 0
    fine = wizard.run(steps)
    print("\n" + tr("The ledger is still in {0}. Delete that folder yourself if you no longer want it.", wizard.home_short(h.dir)))
    if connect.codex_entry():
        print(tr("Codex keeps its entry, because all projects share it. To remove it everywhere: codex mcp remove holon"))
    return 0 if fine else 1


def _mcp(args) -> int:
    if args.dir:
        os.environ["HOLON_DIR"] = args.dir
    try:
        Holon.find()
    except HolonError:
        from .ledger import idle
        idle.serve()
        return 0
    from .ledger.tools import mcp
    mcp.run()
    return 0


def _office(args) -> int:
    from .office import server
    home = server.data_dir()
    if args.action == "open":
        return server.serve(args.port, not args.no_open, os.path.realpath(args.project) if args.project else "")
    r = server.running(home)
    if args.action == "stop":
        print(tr("The office is closed.") if server.shut(home) else tr("The office is not open.") if not r else tr("It did not close. Please try again."))
    else:
        print(tr("Open: {0}", server.link(home, r["port"])) if r else tr("Not open. Run `holon office` to open it."))
    return 0


def _doctor(args) -> int:
    from . import wizard
    from .agents import catalog, connect
    from .office import server
    home = server.data_dir()
    rows = catalog.survey()
    wizard.say(wizard.bold(tr("Agents on this computer")))
    wizard.table(rows)
    o = server.Office(home)
    print("\n" + wizard.bold(tr("Talking to each program")) + "  " + wizard.dim(tr("a handshake, no message, no quota")))
    o.upkeep.look()
    bad = 0
    for k, v in o.upkeep.view().items():
        if v["found"]:
            bad += not v["ok"]
            print(f"  {wizard.good('✓') if v['ok'] else wizard.warn('!')} {k:<10} {v['version'] or '-':<18} {tr('ready') if v['ok'] else v['error'] or tr('not checked')}")
    try:
        h = Holon(args.dir) if args.dir else Holon.find()
        print("\n" + wizard.bold(tr("This project")) + "  " + wizard.dim(wizard.home_short(h.root)))
        here = [r["id"] for r in rows if r["bin"]]
        for k in here:
            on = connect.connected(h.root, k)
            print(f"  {wizard.good('✓') if on else wizard.warn('–')} {catalog.VENDORS[k].label:<14} {tr('connected to the ledger') if on else tr('not connected. Run `holon connect`')}")
        if (e := connect.codex_entry()) and e["fixed"]:
            print("  " + wizard.warn(tr("Codex is tied to one fixed folder, so it reads the same ledger in every project. To fix it: holon connect codex")))
    except HolonError:
        print("\n" + tr("No ledger in this folder. Run `holon init` to start one."))
    r = server.running(home)
    print("\n" + wizard.bold(tr("Office")) + "\n  " + tr("Editors: {0}", ", ".join(e["name"] for e in server.editors.listing())) + "\n  " + tr("Data: {0}", wizard.home_short(home))
          + "\n  " + (tr("Open on port {0}", r["port"]) if r else tr("Not open")))
    return 1 if bad else 0
