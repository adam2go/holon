"""Open the office at login. Written only when the user turns it on; turning it off removes that one file."""
from __future__ import annotations

import plistlib
import subprocess
import sys
from pathlib import Path

from ..i18n import tr

LABEL = "os.holon.office"


def _file() -> Path:
    return Path.home() / "Library" / "LaunchAgents" / f"{LABEL}.plist"


def state() -> bool | None:
    """None: not supported on this system."""
    return _file().exists() if sys.platform == "darwin" else None


def turn(on: bool, port: int) -> str:
    if sys.platform != "darwin":
        return tr("Only macOS is supported so far.")
    f = _file()
    if not on:
        f.unlink(missing_ok=True)  # The running office stays; it just no longer starts at the next login
        return ""
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_bytes(plistlib.dumps({"Label": LABEL, "ProgramArguments": [sys.executable, "-m", "holon", "office", "--no-open", "--port", str(port)], "RunAtLoad": True, "ProcessType": "Interactive",
                                  "WorkingDirectory": str(Path.home()), "StandardOutPath": "/dev/null", "StandardErrorPath": "/dev/null"}))
    r = subprocess.run(["plutil", "-lint", str(f)], capture_output=True, text=True)
    if r.returncode:
        f.unlink(missing_ok=True)
        return tr("The login item could not be written.")
    return ""
