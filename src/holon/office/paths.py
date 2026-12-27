"""Where the office keeps its data, and how to write it without breaking it.

Not in ~/.holon: Holon.find() walks up from the current directory looking for .holon/ and would take it for a ledger.
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path


def data_dir(make: bool = True) -> Path:
    env = os.environ.get("HOLON_OFFICE_HOME")
    if env:
        d = Path(env).expanduser()
    elif sys.platform == "darwin":
        d = Path.home() / "Library" / "Application Support" / "Holon"
    elif sys.platform == "win32":
        d = Path(os.environ.get("APPDATA") or Path.home()) / "Holon"
    else:
        d = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "holon"
    if not make:
        return d
    d.mkdir(parents=True, exist_ok=True)
    try:
        d.chmod(0o700)
    except OSError:
        pass
    return d


def write_text(path: Path, text: str) -> None:
    """Writes a temporary file and swaps it in, so a power cut never leaves half a file. Readable only by the owner."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def write_json(path: Path, obj) -> None:
    write_text(path, json.dumps(obj, ensure_ascii=False, indent=2))


def read_json(path: Path, default=None):
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return default
