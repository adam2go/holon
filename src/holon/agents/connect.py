"""Tells each agent about the ledger, using what the industry already has:

AGENTS.md   the lasting part: intent, boundaries, rules, how to work. Codex, Antigravity, Cursor and others read it
CLAUDE.md   one line, @AGENTS.md, so Claude Code reads the same text
Skill       the details, loaded only when needed
MCP         the changing part: reading the situation, writing progress and proposals

Three promises: nothing changes before the person has seen the list; text the person wrote is never touched
(Holon owns only the part between its two markers); and `remove` takes everything out again.

Entries that only make sense on this computer stay out of the project's git history: Claude Code's go into its own
private settings, Antigravity's file is listed in .git/info/exclude.
"""
from __future__ import annotations

import difflib
import json
import os
import re
import sys
import tempfile
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path

from ..i18n import tr
from ..ledger.brief import inherited
from ..ledger.store import DIRNAME, Holon
from . import catalog
from .catalog import find

BEGIN, END = "<!-- holon:begin -->", "<!-- holon:end -->"
SKILL = Path(__file__).parent / "skill" / "SKILL.md"
PLUGIN = ".agents/plugins/holon"


@dataclass
class Step:
    what: str                      # create / edit / run
    where: str                     # a file in the project, or a command
    why: str
    do: Callable[[], str]          # returns an error text, empty when it worked
    preview: str = ""


# ---------------------------------------------------------------- Texts

def agents_block(h: Holon) -> str:
    say = h.say
    _, body = h.intent()
    intent = re.sub(r"^## ", "### ", body.strip(), flags=re.M)
    bounds, rules = inherited(h, "boundaries"), inherited(h, "rules")
    out = [
        "<!-- " + say("Written by Holon. Edit .holon/intent.md, boundaries.md or rules.md instead, then run `holon sync`.") + " -->",
        "# " + say("Shared ledger (Holon)"),
        "",
        say("This project keeps a ledger in `.holon/`, shared by one person and all agent sessions. **It wins over your own memory and over chat history.** Someone else may have worked here a moment ago."),
        "",
        "1. " + say("**Before you start**, call the MCP tool `holon_brief` for goals, progress, decisions and boundaries. If you do not have that tool, read the files in `.holon/`."),
        "2. " + say("**Do not reopen decisions in force.** To overturn one, propose a new one with `holon_propose_decision` and `supersedes`."),
        "3. " + say("**When the person settles something**, record it with `holon_propose_decision`. It takes effect once the person confirms it. Never confirm it for them: do not run `holon confirm`, and do not call the office's API."),
        "4. " + say("**At a boundary listed below**, stop and use `holon_escalate`."),
        "5. " + say("**Before you finish**, write progress back with `holon_update_goal`: where things stand, and the next step."),
        "",
        say("Details are in the skill `holon`."),
    ]
    if intent:
        out += ["", "## " + say("Intent"), "", intent]
    if bounds:
        out += ["", "## " + say("Boundaries: stop and ask first"), "", *(f"- {b}" for b in bounds)]
    if rules:
        out += ["", "## " + say("Rules"), "", *(f"- {r}" for r in rules)]
    return "\n".join(out)


def _read(p: Path) -> str:
    try:
        return p.read_text("utf-8")
    except (OSError, UnicodeDecodeError):
        return ""


def with_block(text: str, block: str) -> str:
    """Puts the block between the markers, or at the end when there are none yet."""
    new = f"{BEGIN}\n{block.strip()}\n{END}"
    if BEGIN in text and END in text:
        pre, rest = text.split(BEGIN, 1)
        return pre + new + rest.split(END, 1)[1]
    return (text.rstrip() + "\n\n" if text.strip() else "") + new + "\n"


def without_block(text: str) -> str:
    if BEGIN not in text or END not in text:
        return text
    pre, rest = text.split(BEGIN, 1)
    post = rest.split(END, 1)[1]
    return pre.rstrip() + "\n" + ("\n" + post.lstrip() if post.strip() else "") if pre.strip() else post.lstrip()


# ---------------------------------------------------------------- MCP

def holon_command() -> str:
    """The `holon` program to write into agent settings. Prefers the launcher on PATH, whose place survives upgrades."""
    exe = "holon.exe" if catalog.WINDOWS else "holon"
    mine = Path(sys.executable).parent / exe
    on_path = catalog.which("holon")
    if on_path and (not mine.exists() or Path(on_path).resolve() == mine.resolve()):
        return on_path
    return str(mine) if mine.exists() else on_path or "holon"


def claude_home() -> Path:
    d = os.environ.get("CLAUDE_CONFIG_DIR")
    return Path(d) / ".claude.json" if d else Path.home() / ".claude.json"


def codex_config() -> Path:
    return Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "config.toml"


def codex_entry() -> dict | None:
    """The one [mcp_servers.holon] entry in Codex's settings: {"command", "fixed"}. fixed: tied to a single folder."""
    m = re.search(r"(?ms)^\[mcp_servers\.holon\]\s*$(.*?)(?=^\[(?!mcp_servers\.holon\.)|\Z)", _read(codex_config()))
    if not m:
        return None
    c = re.search(r'(?m)^\s*command\s*=\s*["\'](.+?)["\']\s*$', m[1])
    return {"command": c[1] if c else "", "fixed": "HOLON_DIR" in m[1]}


def connected(root: Path, kind: str) -> bool:
    """Whether this agent reaches the ledger. Reads settings only; does not start anything."""
    if kind == "claude":
        try:
            if "holon" in (json.loads(_read(root / ".mcp.json") or "{}").get("mcpServers") or {}):
                return True
            d = json.loads(_read(claude_home()) or "{}")
            return "holon" in (((d.get("projects") or {}).get(str(root)) or {}).get("mcpServers") or {}) or "holon" in (d.get("mcpServers") or {})
        except (ValueError, AttributeError):
            return False
    if kind == "codex":
        e = codex_entry()
        return bool(e and not e["fixed"])
    if kind == "agy":
        return "holon" in _read(root / PLUGIN / "mcp_config.json")
    return False


# ---------------------------------------------------------------- Steps

def _exclude(root: Path, *patterns: str) -> None:
    """Hides files from this clone's git without touching the shared .gitignore."""
    code, text = catalog.ask("git", "rev-parse", "--git-path", "info/exclude", cwd=str(root)) if catalog.which("git") else (-1, "")
    if code != 0:
        return
    p = Path(root, text)
    old = _read(p)
    if new := [x for x in patterns if x not in old.splitlines()]:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text((old.rstrip("\n") + "\n" if old else "") + "\n".join(new) + "\n", "utf-8")


def _file(root: Path, rel: str, text: str, why: str, hide: bool = False) -> Step | None:
    p = root / rel
    old = _read(p)
    if old == text:
        return None

    def do() -> str:
        try:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text, "utf-8")
        except OSError as e:
            return str(e)
        if hide:
            _exclude(root, "/" + rel)
        return ""
    diff = "\n".join(list(difflib.unified_diff(old.splitlines(), text.splitlines(), lineterm="", n=1))[2:])
    return Step("edit" if p.exists() else "create", rel, why, do, diff)


def _command(b: str, args: list[str], why: str, root: Path) -> Step:
    def do() -> str:
        code, text = catalog.ask(b, *args, timeout=40, cwd=str(root))
        return "" if code == 0 else text.splitlines()[-1] if text else f"exit {code}"
    shown = " ".join([Path(b).stem, *args])
    return Step("run", shown, why, do, shown)


def plan(root: Path, block: str, kinds: Iterable[str], share: bool = False, private: bool = False) -> list[Step]:
    """What still has to change for these agents to use the ledger. Empty when everything is in place.

    block:   the text for AGENTS.md, from agents_block().
    share:   also write .mcp.json, so teammates with Holon installed are connected after cloning.
    private: leave no trace in the project's git: no AGENTS.md or CLAUDE.md, everything else excluded locally."""
    kinds, steps = list(kinds), []
    if private:
        def hide() -> str:
            _exclude(root, f"/{DIRNAME}/", "/.claude/skills/holon/", "/.agents/skills/holon/", f"/{PLUGIN}/")
            return ""
        steps.append(Step("edit", ".git/info/exclude", tr("keeps the ledger out of this project's git history"), hide))
    else:
        agents, claude = root / "AGENTS.md", root / "CLAUDE.md"
        steps.append(_file(root, "AGENTS.md", with_block(_read(agents), block), tr("adds one marked section, your own text stays")))
        same = claude.exists() and claude.resolve() == agents.resolve()
        if "claude" in kinds and not same and not re.search(r"(?m)^\s*@(\./)?AGENTS\.md\s*$", _read(claude)):
            steps.append(_file(root, "CLAUDE.md", with_block(_read(claude), "@AGENTS.md"), tr("one line that points Claude Code to AGENTS.md")))
    skill, why = SKILL.read_text("utf-8"), tr("how to work with the ledger, read only when needed")
    if "claude" in kinds:
        steps.append(_file(root, ".claude/skills/holon/SKILL.md", skill, why))
    if {"codex", "agy"} & set(kinds):
        steps.append(_file(root, ".agents/skills/holon/SKILL.md", skill, why))

    me = holon_command()
    if "claude" in kinds:
        if share and not private:
            cfg = json.loads(_read(root / ".mcp.json") or "{}")
            cfg.setdefault("mcpServers", {})["holon"] = {"type": "stdio", "command": "holon", "args": ["mcp"]}
            steps.append(_file(root, ".mcp.json", json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", tr("connects Claude Code for everyone who clones this project")))
        elif not connected(root, "claude") and (b := find("claude")):
            steps.append(_command(b, ["mcp", "add", "--scope", "local", "holon", "--", me, "mcp"], tr("connects Claude Code, only on this computer and only for this project"), root))
    if "codex" in kinds and not connected(root, "codex") and (b := find("codex")):
        steps.append(_command(b, ["mcp", "add", "holon", "--", me, "mcp"], tr("connects Codex. Its list is shared by all projects; where there is no ledger, Holon stays silent"), root))
    if "agy" in kinds:
        entry = {"mcpServers": {"holon": {"command": me, "args": ["mcp"], "env": {"HOLON_DIR": str(root)}}}}
        meta = {"name": "holon", "displayName": "Holon", "description": "The project's shared ledger: goals, decisions, boundaries, activity."}
        steps.append(_file(root, f"{PLUGIN}/plugin.json", json.dumps(meta, indent=2) + "\n", tr("connects Antigravity"), hide=True))
        steps.append(_file(root, f"{PLUGIN}/mcp_config.json", json.dumps(entry, ensure_ascii=False, indent=2) + "\n", tr("connects Antigravity, only on this computer"), hide=True))
    return [s for s in steps if s]


def prepare(root: Path, kinds: Iterable[str], title: str = "", share: bool = False, private: bool = False) -> list[Step]:
    """Like plan(), and starts the ledger first when this folder has none. Nothing is written here until the steps run."""
    if (root / DIRNAME).is_dir():
        return plan(root, agents_block(Holon(root)), kinds, share, private)
    with tempfile.TemporaryDirectory() as tmp:  # a draft, only to know what AGENTS.md will say
        block = agents_block(Holon.init(tmp, title or root.name))

    def start() -> str:
        Holon.init(root, title)
        return ""
    return [Step("create", f"{DIRNAME}/", tr("the ledger: goals, decisions and boundaries as plain Markdown"), start), *plan(root, block, kinds, share, private)]


def apply(steps: list[Step], on_step: Callable[[Step, str], None] = lambda s, e: None) -> list[tuple[Step, str]]:
    """Runs the steps and returns the ones that failed, with the reason. One failure does not stop the rest."""
    bad = []
    for s in steps:
        e = s.do()
        on_step(s, e)
        if e:
            bad.append((s, e))
    return bad


def sync(h: Holon) -> list[str]:
    """Refreshes what is already there after the intent, boundaries or rules changed. Never adds anything new."""
    changed = []
    for rel, text in (("AGENTS.md", agents_block(h)),):
        old = _read(h.root / rel)
        if BEGIN in old and (new := with_block(old, text)) != old:
            (h.root / rel).write_text(new, "utf-8")
            changed.append(rel)
    skill = SKILL.read_text("utf-8")
    for rel in (".claude/skills/holon/SKILL.md", ".agents/skills/holon/SKILL.md"):
        p = h.root / rel
        if p.exists() and _read(p) != skill:
            p.write_text(skill, "utf-8")
            changed.append(rel)
    return changed


# ---------------------------------------------------------------- Taking it out again

def removal(h: Holon) -> list[Step]:
    """Everything `plan` may have added. The ledger itself stays."""
    root, steps = h.root, []

    def cut(p: Path) -> Callable[[], str]:
        def do() -> str:
            rest = without_block(_read(p))
            if rest.strip():
                p.write_text(rest, "utf-8")
            else:  # there was nothing but our section
                p.unlink()
            return ""
        return do

    def drop(p: Path) -> Callable[[], str]:
        def do() -> str:
            p.unlink()
            d = p.parent
            while d != root and not any(d.iterdir()):
                d.rmdir()
                d = d.parent
            return ""
        return do
    for rel in ("AGENTS.md", "CLAUDE.md"):
        p = root / rel
        if BEGIN in _read(p) and not p.is_symlink():
            steps.append(Step("edit", rel, tr("removes the marked section, your own text stays"), cut(p)))
    for rel in (".claude/skills/holon/SKILL.md", ".agents/skills/holon/SKILL.md", f"{PLUGIN}/plugin.json", f"{PLUGIN}/mcp_config.json"):
        if (root / rel).exists():
            steps.append(Step("delete", rel, "", drop(root / rel)))
    shared = root / ".mcp.json"
    try:
        cfg = json.loads(_read(shared) or "{}")
    except ValueError:
        cfg = {}
    if "holon" in (cfg.get("mcpServers") or {}):
        def unshare() -> str:
            del cfg["mcpServers"]["holon"]
            if cfg == {"mcpServers": {}}:
                shared.unlink()
            else:
                shared.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", "utf-8")
            return ""
        steps.append(Step("edit", ".mcp.json", "", unshare))
    elif connected(root, "claude") and (b := find("claude")):
        steps.append(_command(b, ["mcp", "remove", "--scope", "local", "holon"], "", root))
    return steps

