"""Editors: which are installed, how to jump to them, how to put the office into VS Code.

Only opens files inside known projects, only with the editors listed here; nothing from the page is ever run as a command.
"""
from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import time
import zipfile
from pathlib import Path
from urllib.parse import quote

from ..agents.catalog import which
from ..i18n import tr

# id: (name, command, location of the command inside the macOS app, link scheme)
KNOWN = {
    "vscode": ("VS Code", "code", "Visual Studio Code.app/Contents/Resources/app/bin/code", "vscode"),
    "cursor": ("Cursor", "cursor", "Cursor.app/Contents/Resources/app/bin/cursor", "cursor"),
    "windsurf": ("Windsurf", "windsurf", "Windsurf.app/Contents/Resources/app/bin/windsurf", "windsurf"),
    "vscode-insiders": ("VS Code Insiders", "code-insiders", "Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code", "vscode-insiders"),
    "zed": ("Zed", "zed", "Zed.app/Contents/MacOS/cli", "zed"),
    "idea": ("IntelliJ IDEA", "idea", "IntelliJ IDEA.app/Contents/MacOS/idea", ""),
    "finder": ("", "", "", ""),
}
FAMILY = ("vscode", "cursor", "windsurf", "vscode-insiders")  # All of the VS Code family, so the same extension works
PLUGIN = Path(__file__).parent / "vscode"
PLUGIN_ID = "holon.holon-office"


def cli(ed: str) -> str | None:
    if ed not in KNOWN or ed == "finder":
        return None
    _, cmd, app, _ = KNOWN[ed]
    for base in ("/Applications", str(Path.home() / "Applications")):
        p = os.path.join(base, app)
        if app and os.access(p, os.X_OK):
            return p
    return which(cmd)


def listing() -> list[dict]:
    out = []
    for k, (name, *_) in KNOWN.items():
        c = cli(k)
        if c or k == "finder":
            out.append({"id": k, "name": name or tr("Folder"), "plugin": plugin_version(k) if k in FAMILY else None, "can_plugin": k in FAMILY})
    return out


def _run(cmd: list[str]) -> bool:
    try:
        subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        return True
    except OSError:
        return False


def _folder(path: str) -> bool:
    return _run(["open", "-R", path] if sys.platform == "darwin" else ["explorer", path] if sys.platform == "win32" else ["xdg-open", os.path.dirname(path) if os.path.isfile(path) else path])


def open_in(ed: str, project: str, file: str = "", line: int = 0) -> bool:
    """Opens the project in the editor, or one file in it. file is relative; anything outside the project is refused."""
    root = os.path.realpath(project)
    target = os.path.realpath(os.path.join(root, file)) if file else root
    if not (target == root or target.startswith(root + os.sep)) or not os.path.exists(target):
        return False
    c = cli(ed)
    if not c:
        return _folder(target)
    if not file:
        return _run([c, root])
    if ed in FAMILY:
        return _run([c, root, "-g", f"{target}:{max(1, int(line))}"])
    if ed == "zed":
        return _run([c, root, f"{target}:{max(1, int(line))}"])
    return _run([c, "--line", str(max(1, int(line))), target])


def session_url(ed: str, family: str, sid: str) -> str:
    """Jumps to this session inside the editor. The Claude and Codex extensions both offer this entry point."""
    scheme = KNOWN[ed][3] if ed in FAMILY else ""
    if not scheme or not sid:
        return ""
    if family == "claude":
        return f"{scheme}://anthropic.claude-code/open?session={quote(sid)}"
    if family == "codex":
        return f"{scheme}://openai.chatgpt/local/{quote(sid)}"
    return ""


def open_url(url: str) -> bool:
    if not url.startswith(tuple(f"{KNOWN[k][3]}://" for k in FAMILY)):
        return False
    return _run(["open", url] if sys.platform == "darwin" else ["cmd", "/c", "start", "", url] if sys.platform == "win32" else ["xdg-open", url])


def jump(ed: str, project: str, url: str) -> bool:
    """The link lands in the most recently used window, so bring this project's window to the front first."""
    if not url or not open_in(ed, project):
        return False
    time.sleep(1)
    return open_url(url)


# ---------------------------------------------------------------- Putting the office into VS Code

def _manifest() -> dict:
    """package.json with its texts filled in (they live in package.nls.json, one file per language)."""
    words = json.loads((PLUGIN / "package.nls.json").read_text("utf-8"))
    return {k: words.get(v.strip("%"), v) if isinstance(v, str) else v for k, v in json.loads((PLUGIN / "package.json").read_text("utf-8")).items()}


def plugin_version(ed: str) -> str:
    """Version of the installed extension; empty when not installed."""
    base = Path.home() / {"vscode": ".vscode", "cursor": ".cursor", "windsurf": ".windsurf", "vscode-insiders": ".vscode-insiders"}[ed] / "extensions"
    found = sorted(base.glob(f"{PLUGIN_ID}-*/package.json"), key=lambda p: p.stat().st_mtime) if base.is_dir() else []
    try:
        return json.loads(found[-1].read_text("utf-8")).get("version", "") if found else ""
    except (OSError, ValueError):
        return ""


def vsix() -> bytes:
    """A VS Code extension package is a zip with an agreed layout, so no packaging tool is needed."""
    m, buf = _manifest(), io.BytesIO()
    esc = lambda s: str(s).replace("&", "&amp;").replace("<", "&lt;").replace('"', "&quot;")  # noqa: E731
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   + "".join(f'<Default Extension="{e}" ContentType="{t}"/>' for e, t in ((".json", "application/json"), (".js", "application/javascript"), (".svg", "image/svg+xml"), (".png", "image/png"), (".md", "text/markdown"), (".vsixmanifest", "text/xml"))) + "</Types>")
        z.writestr("extension.vsixmanifest", f'''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata><Identity Language="en-US" Id="{esc(m["name"])}" Version="{esc(m["version"])}" Publisher="{esc(m["publisher"])}"/><DisplayName>{esc(m["displayName"])}</DisplayName><Description xml:space="preserve">{esc(m["description"])}</Description>
  <Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="{esc(m["engines"]["vscode"])}"/><Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui"/></Properties></Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/>
  <Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets>
</PackageManifest>''')
        for f in sorted(PLUGIN.rglob("*")):
            if f.is_file() and not f.name.startswith("."):
                z.write(f, "extension/" + f.relative_to(PLUGIN).as_posix())
    return buf.getvalue()


def install_plugin(ed: str, folder: Path, extra: list[str] = ()) -> tuple[bool, str]:
    """Only runs after the user clicked "Install"."""
    c = cli(ed)
    if not c or ed not in FAMILY:
        return False, tr("This editor was not found.")
    f = folder / f"holon-office-{_manifest()['version']}.vsix"
    f.write_bytes(vsix())
    try:
        r = subprocess.run([c, "--install-extension", str(f), "--force", *extra], capture_output=True, text=True, timeout=90, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError) as e:
        return False, str(e)
    finally:
        f.unlink(missing_ok=True)
    time.sleep(0.2)
    return r.returncode == 0, (r.stdout + r.stderr).strip()[-300:]
