"""Finding, installing, signing in and connecting. All vendor programs are fakes in a temporary home folder."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

os.environ["HOLON_LANG"] = "en"

from holon.agents import catalog, connect, setup  # noqa: E402
from holon.ledger.store import Holon  # noqa: E402
from holon.office.config import Config  # noqa: E402
from holon.office.upkeep import Upkeep  # noqa: E402

FAKE = Path(__file__).with_name("fake_agents.py")


class Base(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.home = Path(os.path.realpath(t.name))
        self.root = self.home / "shop"
        self.root.mkdir()
        gone = {k: "" for k in ("HOLON_CLAUDE_BIN", "HOLON_CODEX_BIN", "HOLON_ANTIGRAVITY_BIN", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "HOLON_DIR")}
        for p in (mock.patch.dict(os.environ, {**gone, "HOME": str(self.home), "PATH": f"{self.home}/.local/bin:/usr/bin:/bin"}),
                  mock.patch.object(catalog, "folders", lambda: [f"{self.home}/.local/bin", "/usr/bin", "/bin"])):
            p.start()
            self.addCleanup(p.stop)

    def put(self, rel: str) -> str:
        p = self.home / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(f"#!/bin/sh\nexec {sys.executable} {FAKE} \"$@\"\n")
        p.chmod(0o755)
        return str(p)

    def git(self, *a):
        return subprocess.run(["git", "-C", str(self.root), "-c", "user.name=t", "-c", "user.email=t@example.com", *a], capture_output=True, text=True, check=True).stdout


class FindTest(Base):
    def test_no_editor_needed(self):
        self.assertIsNone(catalog.find("claude"))
        b = self.put(".local/bin/claude")
        self.assertEqual((catalog.find("claude"), catalog.source("claude", b)["via"]), (b, "self"))

    def test_bundled_with_an_editor(self):
        for editor, via, name in ((".vscode", "vscode", "VS Code"), (".cursor", "cursor", "Cursor")):
            b = self.put(f"{editor}/extensions/anthropic.claude-code-2.0.0-x/resources/native-binary/claude")
            self.assertEqual(catalog.find("claude"), b)
            self.assertEqual(catalog.source("claude", b), {"from": f"bundled with the {name} extension", "via": via})
            shutil.rmtree(self.home / editor)

    def test_own_program_wins_over_bundled(self):
        self.put(".vscode/extensions/openai.chatgpt-1.0-x/bin/linux/codex")
        b = self.put(".local/bin/codex")
        self.assertEqual(catalog.find("codex"), b)

    def test_signed_in(self):
        ps = {k: self.put(f".local/bin/{v.command}") for k, v in catalog.VENDORS.items()}
        self.assertEqual({catalog.signed_in(k, b) for k, b in ps.items()}, {False})
        (self.home / ".fake-signed-in").touch()
        self.assertEqual({catalog.signed_in(k, b) for k, b in ps.items()}, {True})


class SetupTest(Base):
    def script(self, body: str):
        p = self.home / "installer.sh"
        p.write_text(body)
        return mock.patch.object(catalog, "install_cmd", lambda k: ["/bin/sh", str(p)])

    def test_install_commands_are_the_official_ones(self):
        for v in catalog.VENDORS.values():
            self.assertTrue(v.script.startswith("https://"))
            self.assertIn(v.script, " ".join(catalog.install_cmd(v.id)))
            self.assertIn(v.script, catalog.install_text(v.id))

    def test_a_failed_download_runs_nothing(self):
        v = catalog.VENDORS["codex"]
        with mock.patch.dict(catalog.VENDORS, {"codex": catalog.Vendor(**{**{f: getattr(v, f) for f in v.__dataclass_fields__}, "script": "https://127.0.0.1:9/x.sh"})}):
            self.assertFalse(setup.install("codex", lambda s: None))

    def test_install(self):
        src = self.put("dl/claude")
        lines = []
        with self.script(f"echo getting it; mkdir -p ~/.local/bin; cp {src} ~/.local/bin/claude"):
            self.assertTrue(setup.install("claude", lines.append))
        self.assertEqual(lines, ["getting it"])

    def upkeep(self) -> Upkeep:
        data = self.home / "data"
        data.mkdir(exist_ok=True)
        return Upkeep(Config(data))

    def until(self, f, sec=20):
        end = time.time() + sec
        while time.time() < end:
            if f():
                return
            time.sleep(0.05)
        self.fail("timed out")

    def test_from_the_page(self):
        u, src = self.upkeep(), self.put("dl/codex")
        self.assertEqual((u.view()["codex"]["found"], u.view()["codex"]["install"]), (False, catalog.install_text("codex")))
        with self.script(f"echo working; mkdir -p ~/.local/bin; cp {src} ~/.local/bin/codex"):
            self.assertEqual(u.install("codex"), "")
            self.assertNotEqual(u.install("codex"), "")  # only once at a time
            self.until(lambda: not u.busy)
        x = u.view()["codex"]
        self.assertEqual((x["found"], x["ok"], x["log"]), (True, True, ""))

    def test_failed_install_says_why(self):
        u = self.upkeep()
        with self.script("echo no space left; exit 1"):
            u.install("claude")
            self.until(lambda: not u.busy)
        log = u.view()["claude"]["log"]
        self.assertIn("no space left", log)
        self.assertIn("npm install -g @anthropic-ai/claude-code", log)

    def test_sign_in_with_a_code(self):
        self.put(".local/bin/agy")
        u = self.upkeep()
        self.assertEqual(u.login("agy"), "")
        self.until(lambda: u.live.get("agy", {}).get("url"))
        self.assertEqual(u.view()["agy"]["live"]["url"], "https://example.com/sign-in?code=1")
        u.type("agy", " 1234 ")
        self.until(lambda: not u.busy)
        self.assertTrue(catalog.signed_in("agy", catalog.find("agy")))

    def test_cancel_sign_in(self):
        self.put(".local/bin/codex")
        u = self.upkeep()
        u.login("codex")
        self.until(lambda: u.procs)
        u.cancel("codex")
        self.until(lambda: not u.busy)
        self.assertEqual(u.view()["codex"]["log"], "")


class ConnectTest(Base):
    def go(self, *kinds, **kw):
        steps = connect.prepare(self.root, kinds, **kw)
        self.assertEqual(connect.apply(steps), [])
        return [s.where for s in steps]

    def mcp(self):
        p = self.home / "mcp.log"
        return p.read_text().splitlines() if p.exists() else []

    def files(self):
        return sorted(str(p.relative_to(self.root)) for p in self.root.rglob("*") if p.is_file() and not {".git", ".holon"} & set(p.relative_to(self.root).parts))

    def test_nothing_happens_before_the_steps_run(self):
        self.put(".local/bin/claude")
        connect.prepare(self.root, ["claude"])
        self.assertEqual((list(self.root.iterdir()), self.mcp()), ([], []))

    def test_one_agent(self):
        self.put(".local/bin/claude")
        self.go("claude")
        self.assertEqual(self.files(), [".claude/skills/holon/SKILL.md", "AGENTS.md", "CLAUDE.md"])
        self.assertEqual(len(self.mcp()), 1)
        self.assertRegex(self.mcp()[0], r"^mcp add --scope local holon -- \S*holon mcp$")
        text = (self.root / "AGENTS.md").read_text()
        self.assertNotIn(str(self.home), text)
        self.assertNotIn("## Intent", text)  # nothing written yet, so nothing is said

    def test_own_text_is_kept_and_comes_back(self):
        (self.root / "AGENTS.md").write_text("# Mine\n\nUse tabs.\n")
        (self.root / "CLAUDE.md").write_text("Be brief.\n")
        self.put(".local/bin/claude")
        self.put(".local/bin/agy")
        self.go("claude", "agy")
        self.assertTrue((self.root / "AGENTS.md").read_text().startswith("# Mine\n\nUse tabs.\n"))
        h = Holon(self.root)
        connect.sync(h)
        self.assertEqual((self.root / "AGENTS.md").read_text().count(connect.BEGIN), 1)
        self.assertEqual(connect.apply(connect.removal(h)), [])
        self.assertEqual(self.files(), ["AGENTS.md", "CLAUDE.md"])
        self.assertEqual(((self.root / "AGENTS.md").read_text(), (self.root / "CLAUDE.md").read_text()), ("# Mine\n\nUse tabs.\n", "Be brief.\n"))
        self.assertTrue((self.root / ".holon/intent.md").exists())

    def test_second_run_changes_nothing(self):
        self.put(".local/bin/agy")
        self.go("agy")
        self.assertEqual(self.go("agy"), [])

    def test_claude_md_linked_to_agents_md(self):
        (self.root / "AGENTS.md").write_text("# Mine\n")
        (self.root / "CLAUDE.md").symlink_to("AGENTS.md")
        self.go("claude")
        self.assertTrue((self.root / "CLAUDE.md").is_symlink())
        self.assertEqual((self.root / "AGENTS.md").read_text().count(connect.BEGIN), 1)

    def test_claude_md_already_points_to_agents_md(self):
        (self.root / "CLAUDE.md").write_text("@AGENTS.md\n")
        self.assertNotIn("CLAUDE.md", self.go("claude"))

    def test_computer_specific_files_stay_out_of_git(self):
        self.git("init", "-q")
        self.go("agy")
        self.git("add", "-A")
        staged = self.git("diff", "--cached", "--name-only").split()
        self.assertIn(".holon/intent.md", staged)
        self.assertNotIn(".agents/plugins/holon/mcp_config.json", staged)
        self.assertNotIn(str(self.home), self.git("diff", "--cached"))

    def test_private(self):
        self.git("init", "-q")
        self.go("agy", private=True)
        self.assertEqual(self.git("status", "--porcelain"), "")

    def test_share_keeps_other_servers(self):
        (self.root / ".mcp.json").write_text('{"mcpServers": {"other": {"command": "x"}}}')
        self.go("claude", share=True)
        cfg = json.loads((self.root / ".mcp.json").read_text())["mcpServers"]
        self.assertEqual((set(cfg), cfg["holon"]["command"]), ({"other", "holon"}, "holon"))
        connect.apply(connect.removal(Holon(self.root)))
        self.assertEqual(json.loads((self.root / ".mcp.json").read_text()), {"mcpServers": {"other": {"command": "x"}}})

    def test_codex_tied_to_one_folder_is_noticed(self):
        self.put(".local/bin/codex")
        cfg = self.home / ".codex/config.toml"
        cfg.parent.mkdir()
        cfg.write_text('[mcp_servers.holon]\ncommand = "/x/holon"\nargs = ["mcp"]\nenv = { HOLON_DIR = "/somewhere" }\n\n[tui]\nx = 1\n')
        self.assertTrue(connect.codex_entry()["fixed"])
        self.assertTrue(any(w.startswith("codex mcp add holon") for w in self.go("codex")))
        cfg.write_text('[mcp_servers.holon]\ncommand = "/x/holon"\nargs = ["mcp"]\n\n[mcp_servers.other]\nenv = { HOLON_DIR = "/x" }\n')
        self.assertFalse(connect.codex_entry()["fixed"])


if __name__ == "__main__":
    unittest.main()
