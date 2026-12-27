"""Every text has a Chinese version, and the language packs hold nothing that is no longer used."""
import ast
import json
import re
import unittest
from pathlib import Path

from holon.i18n import tr_in

ROOT = Path(__file__).parent.parent
SLOT = re.compile(r"\{\d")


def python_keys():
    keys, plain = set(), set()
    for f in (ROOT / "src/holon").rglob("*.py"):
        for n in ast.walk(ast.parse(f.read_text("utf-8"))):
            if isinstance(n, ast.Constant) and isinstance(n.value, str):
                plain.add(n.value)
            if isinstance(n, ast.Call) and (getattr(n.func, "id", None) in ("tr", "say", "t") or getattr(n.func, "attr", None) == "say") and n.args:
                keys |= {c.value for c in ast.walk(n.args[0]) if isinstance(c, ast.Constant) and isinstance(c.value, str)}
    return keys, plain


def js_keys():
    src = "\n".join(f.read_text("utf-8") for f in (ROOT / "web/src").rglob("*.js"))
    return {m[2].replace("\\'", "'").replace("\\n", "\n") for m in re.finditer(r"""\btr\(\s*(['"])((?:(?!\1)[^\\]|\\.)*)\1""", src)}


class I18nTest(unittest.TestCase):
    def check(self, keys, zh, used):
        self.assertEqual(sorted(k for k in keys if re.search(r"[a-zA-Z]{2}", k) and k not in zh), [], "no Chinese version")
        self.assertEqual(sorted(k for k in zh if k not in used), [], "no longer used")
        for k, v in zh.items():
            self.assertLessEqual({m[0] for m in SLOT.finditer(v)}, {m[0] for m in SLOT.finditer(k)}, k)

    def test_python(self):
        from holon.ledger.store import DEFAULT_BOUNDARIES
        keys, plain = python_keys()
        self.check((keys | set(DEFAULT_BOUNDARIES)) - {"/compact", "from", "id", "label", "version"}, json.loads((ROOT / "src/holon/locales/zh.json").read_text("utf-8")), plain)

    def test_page(self):
        keys = js_keys()
        self.check(keys, json.loads((ROOT / "web/src/zh.json").read_text("utf-8")), keys)

    def test_plural(self):
        self.assertEqual([tr_in("en", "{0} {0|day|days} ago", n) for n in (1, 2)], ["1 day ago", "2 days ago"])


if __name__ == "__main__":
    unittest.main()
