"""What Holon knows about each vendor's program. Everything vendor-specific about finding, installing,
signing in and updating is in this one table; when a vendor changes something, only this file changes.

No editor is needed. A program counts wherever it is: installed on its own, with npm or Homebrew,
or bundled inside a VS Code style extension.
"""
from __future__ import annotations

import glob
import json
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

from ..i18n import tr

EDITORS = {".vscode": "VS Code", ".vscode-insiders": "VS Code Insiders", ".cursor": "Cursor", ".windsurf": "Windsurf", ".vscode-oss": "VSCodium",
           ".vscode-server": "VS Code", ".cursor-server": "Cursor"}
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\r")
WINDOWS = sys.platform == "win32"


@dataclass(frozen=True)
class Vendor:
    id: str
    label: str
    maker: str
    command: str
    env: str                       # overrides the location of the program
    script: str                    # the vendor's official installer (macOS, Linux)
    script_win: str
    docs: str
    login: tuple[str, ...]
    status: tuple[str, ...]        # exit code 0 when signed in
    shell: str = "bash"            # what the vendor's instructions pipe the installer into
    npm: str = ""                  # fallback when the installer's site cannot be reached
    extension: str = ""            # id of the editor extension that bundles the program
    bundled: str = ""              # where the program sits inside that extension
    places: tuple[str, ...] = ()   # other places it is known to live
    logins: dict = field(default_factory=dict)  # other ways to sign in: {name: arguments}


VENDORS = {v.id: v for v in (
    Vendor("claude", "Claude Code", "Anthropic", "claude", "HOLON_CLAUDE_BIN",
           "https://claude.ai/install.sh", "https://claude.ai/install.ps1", "https://code.claude.com/docs/en/setup",
           ("auth", "login", "--claudeai"), ("auth", "status"), npm="@anthropic-ai/claude-code",
           extension="anthropic.claude-code", bundled="resources/native-binary/claude", places=("~/.claude/local/claude",),
           logins={"console": ("auth", "login", "--console")}),
    Vendor("codex", "Codex", "OpenAI", "codex", "HOLON_CODEX_BIN",
           "https://chatgpt.com/codex/install.sh", "https://chatgpt.com/codex/install.ps1", "https://developers.openai.com/codex/cli",
           ("login",), ("login", "status"), shell="sh", npm="@openai/codex",
           extension="openai.chatgpt", bundled="bin/*/codex", logins={"device": ("login", "--device-auth")}),
    Vendor("agy", "Antigravity", "Google", "agy", "HOLON_ANTIGRAVITY_BIN",
           "https://antigravity.google/cli/install.sh", "https://antigravity.google/cli/install.ps1", "https://antigravity.google/docs/cli",
           ("login",), ("login", "--status"), places=("~/.gemini/bin/agy",)),
)}


# ---------------------------------------------------------------- Finding programs

def _runs(p: str) -> bool:
    return os.path.isfile(p) and os.access(p, os.X_OK)


def folders() -> list[str]:
    """Where command-line programs usually live. An office opened from an editor or at login gets a very short PATH."""
    home = Path.home()
    usual = [home / ".local/bin", "/opt/homebrew/bin", "/usr/local/bin", home / ".npm-global/bin", home / ".bun/bin", home / ".volta/bin", home / "bin"]
    if WINDOWS:
        usual = [home / ".local/bin", Path(os.environ.get("APPDATA", home)) / "npm", Path(os.environ.get("LOCALAPPDATA", home)) / "Programs"]
    return list(dict.fromkeys([*filter(None, os.environ.get("PATH", "").split(os.pathsep)), *map(str, usual)]))


def which(name: str) -> str | None:
    return shutil.which(name, path=os.pathsep.join(folders()))


def find(kind: str, override: str = "") -> str | None:
    """The program of a vendor: the place the user set, the environment, the command line, then editor extensions."""
    if override:
        p = os.path.expanduser(override)
        return p if _runs(p) else None
    v = VENDORS[kind]
    if os.environ.get(v.env):
        return os.environ[v.env]
    if p := which(v.command):
        return p
    for x in v.places:
        if _runs(p := os.path.expanduser(x) + (".exe" if WINDOWS else "")):
            return p
    if v.extension:
        tail = v.bundled + (".exe" if WINDOWS else "")
        found = [p for e in EDITORS for p in glob.glob(str(Path.home() / e / "extensions" / f"{v.extension}-*" / tail)) if _runs(p)]
        if found:
            return max(found, key=os.path.getmtime)
    return None


def source(kind: str, b: str) -> dict:
    """Who installed this program: {"from": text for people, "via": editor id or "self"}."""
    real = str(Path(b).resolve())
    if m := re.search(r"[/\\](\.[\w-]+)[/\\]extensions[/\\]", b):
        if m[1] in EDITORS and kind in VENDORS and VENDORS[kind].extension:
            via = {".cursor-server": "cursor", ".vscode-server": "vscode"}.get(m[1], m[1][1:])
            return {"from": tr("bundled with the {0} extension", EDITORS[m[1]]), "via": via}
    if "node_modules" in real:
        return {"from": tr("installed with npm"), "via": "self"}
    if "/Cellar/" in real or "/Caskroom/" in real or "/homebrew/" in real:
        return {"from": tr("installed with Homebrew"), "via": "self"}
    return {"from": tr("standalone"), "via": "self"}


# ---------------------------------------------------------------- Asking a program

def clean_env(**extra: str) -> dict:
    """Holon may itself have been started from inside an agent; do not pass that agent's session variables on.
    Adds the usual program folders, so a program can find its own helpers."""
    e = {k: v for k, v in os.environ.items() if not k.startswith(("CLAUDE", "CODEX_")) or k in ("CLAUDE_CONFIG_DIR", "CODEX_HOME")}
    return {**e, "PATH": os.pathsep.join(folders()), **extra}


def ask(b: str, *args: str, timeout: float = 15, cwd: str | None = None) -> tuple[int, str]:
    """Runs a program once and returns (exit code, what it printed). -1 when it could not run."""
    try:
        r = subprocess.run([b, *args], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout,
                           stdin=subprocess.DEVNULL, env=clean_env(), cwd=cwd)
    except (OSError, subprocess.SubprocessError) as e:
        return -1, str(e)
    return r.returncode, ANSI.sub("", r.stdout + r.stderr).strip()


def version(b: str) -> str:
    m = re.search(r"\d+\.\d+[\w.\-]*", ask(b, "--version")[1])
    return m[0] if m else ""


def signed_in(kind: str, b: str) -> bool | None:
    """Asks the vendor's own program. None when it does not say."""
    code, text = ask(b, *VENDORS[kind].status)
    if kind == "claude":
        try:
            return bool(json.loads(text[text.index("{"):text.rindex("}") + 1])["loggedIn"])
        except (ValueError, KeyError):
            return None
    low = text.lower()
    if code == 0:
        return "not logged in" not in low and "not signed in" not in low
    return False if "not logged in" in low or "not signed in" in low else None


# ---------------------------------------------------------------- Installing, signing in, updating

def install_text(kind: str) -> str:
    """The vendor's official install command, as people would type it."""
    v = VENDORS[kind]
    return f"irm {v.script_win} | iex" if WINDOWS else f"curl -fsSL {v.script} | {v.shell}"


def install_cmd(kind: str) -> list[str]:
    v = VENDORS[kind]
    if WINDOWS:
        return ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", install_text(kind)]
    # Download first and run second, so a broken download never runs half a script
    get = f'curl -fsSL "{v.script}" -o "$f"' if which("curl") else f'wget -qO "$f" "{v.script}"'
    return ["/bin/sh", "-c", f'f=$(mktemp) && trap \'rm -f "$f"\' EXIT && {get} && {v.shell} "$f"']


def npm_text(kind: str) -> str:
    return f"npm install -g {VENDORS[kind].npm}" if VENDORS[kind].npm else ""


def login_cmd(kind: str, b: str, how: str = "") -> list[str]:
    v = VENDORS[kind]
    return [b, *(v.logins.get(how) or v.login)]


def update_cmd(kind: str, b: str, via: str, editor_cli=None) -> list[str] | None:
    if via != "self":
        c = editor_cli(via) if editor_cli else None
        return [c, "--install-extension", VENDORS[kind].extension, "--force"] if c else None
    return [b, "update"]


def survey(kinds=None) -> list[dict]:
    """One row per vendor for people: found or not, version, where from, signed in."""
    from concurrent.futures import ThreadPoolExecutor

    def look(k):
        b = find(k)
        return {"id": k, "label": VENDORS[k].label, "bin": b, "version": version(b) if b else "", "from": source(k, b)["from"] if b else "",
                "signed_in": signed_in(k, b) if b else None}
    ks = list(kinds or VENDORS)
    with ThreadPoolExecutor(len(ks)) as ex:
        return list(ex.map(look, ks))
