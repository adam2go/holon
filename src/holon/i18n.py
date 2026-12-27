"""Texts in two languages. The source text is English; locales/zh.json holds the Chinese.

{0} is the first argument, {0|day|days} picks the singular when that argument is 1.
The language comes from HOLON_LANG, then the office settings, then the system.
"""
from __future__ import annotations

import functools
import json
import locale
import os
import re
import subprocess
import sys
from pathlib import Path

LANGS = ("en", "zh")
CJK = re.compile(r"[\u4e00-\u9fff]")
_SLOT = re.compile(r"\{(\d)(?:\|([^|}]*)\|([^}]*))?\}")
_now: str | None = None


@functools.lru_cache
def _zh() -> dict[str, str]:
    return json.loads((Path(__file__).parent / "locales" / "zh.json").read_text("utf-8"))


def pick(tag: str | None) -> str:
    """'zh-Hans-CN', 'zh_CN.UTF-8' → 'zh'; anything else that is set → 'en'; nothing → ''."""
    t = (tag or "").strip().lower()
    return "" if not t or t in ("c", "posix") or t.startswith("c.") else "zh" if t.startswith("zh") else "en"


@functools.lru_cache
def system() -> str:
    if sys.platform == "darwin":  # a terminal's LANG often differs from the language the person chose
        try:
            r = subprocess.run(["defaults", "read", "-g", "AppleLanguages"], capture_output=True, text=True, timeout=3)
            if m := re.search(r'"?([a-zA-Z]{2}[\w-]*)"?', r.stdout):
                return pick(m[1])
        except (OSError, subprocess.SubprocessError):
            pass
    for k in ("LC_ALL", "LC_MESSAGES", "LANG"):
        if got := pick(os.environ.get(k)):
            return got
    try:
        return pick(locale.getlocale()[0]) or "en"
    except ValueError:
        return "en"


def use(lang: str) -> None:
    """Set the language for this process. An empty string goes back to automatic."""
    global _now
    _now = lang if lang in LANGS else None


def current() -> str:
    return pick(os.environ.get("HOLON_LANG")) or _now or system()


def tr_in(lang: str, text: str, *args) -> str:
    s = _zh().get(text, text) if lang == "zh" else text

    def slot(m):
        v = args[int(m[1])]
        return str(v) if m[2] is None else m[2] if str(v) == "1" else m[3]
    return _SLOT.sub(slot, s) if args else s


def tr(text: str, *args) -> str:
    return tr_in(current(), text, *args)
