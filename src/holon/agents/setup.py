"""Installs and signs in the vendors' programs. Only ever runs the vendor's own official commands from
catalog.py, and only after the person said yes. Holon never sees passwords, keys or tokens."""
from __future__ import annotations

import re
import subprocess
import threading
from collections.abc import Callable

from . import catalog
from .catalog import ANSI, clean_env, find

URL = re.compile(r"https?://[^\s<>\"')\]]+")
QUIET = {"CODEX_NON_INTERACTIVE": "1", "CI": ""}  # Codex's installer would otherwise ask whether to start right away


def stream(cmd: list[str], on_line: Callable[[str], None], timeout: float, started: Callable[[subprocess.Popen], None] = lambda p: None) -> int:
    """Runs a command, reports each line it prints, returns its exit code. -1 when it could not start or took too long."""
    try:
        p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
                             env=clean_env(**QUIET))
    except OSError as e:
        on_line(str(e))
        return -1
    started(p)
    late = threading.Timer(timeout, p.kill)
    late.start()
    try:
        for line in p.stdout:
            if line := ANSI.sub("", line).strip():
                on_line(line)
        return p.wait()
    finally:
        late.cancel()


def install(kind: str, on_line: Callable[[str], None]) -> bool:
    """Runs the vendor's installer. True when the program is there afterwards."""
    return stream(catalog.install_cmd(kind), on_line, 900) == 0 and bool(find(kind))


def login_here(kind: str, how: str = "") -> bool:
    """Signs in within this terminal. The vendor's program talks to the person directly."""
    b = find(kind)
    if not b:
        return False
    try:
        subprocess.run(catalog.login_cmd(kind, b, how), env=clean_env())
    except (OSError, KeyboardInterrupt):
        return False
    return bool(catalog.signed_in(kind, b))
