"""The ledger: rules of the store, and two different agents working on it through the official MCP client."""
import asyncio
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import mcp.types as types
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

os.environ["HOLON_LANG"] = "en"

from holon.ledger.brief import render_brief, render_pending  # noqa: E402
from holon.ledger.store import Holon, HolonError  # noqa: E402

TOOLS = {"holon_brief", "holon_get", "holon_update_goal", "holon_propose_decision", "holon_propose_charter", "holon_escalate", "holon_log"}


def text(res) -> str:
    return "\n".join(c.text for c in res.content if getattr(c, "type", "") == "text")


async def session(root: Path, name: str, script, elicit=None):
    env = {k: v for k, v in os.environ.items() if k != "HOLON_DIR"}
    params = StdioServerParameters(command=sys.executable, args=["-m", "holon", "mcp"], env=env, cwd=str(root))
    async with stdio_client(params) as (r, w):
        async with ClientSession(r, w, client_info=types.Implementation(name=name, version="0"), elicitation_callback=elicit) as s:
            await s.initialize()
            return await script(s)


class Base(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.root = Path(os.path.realpath(t.name)) / "shop"
        self.root.mkdir()


class AgentsTest(Base):
    def setUp(self):
        super().setUp()
        self.h = Holon.init(self.root)

    def test_two_agents_share_progress_and_decisions(self):
        async def first(s):  # no dialogs in this client
            self.assertEqual({t.name for t in (await s.list_tools()).tools}, TOOLS)
            self.assertIn("G-001", text(await s.call_tool("holon_update_goal", {"title": "Ship v0", "status": "doing", "now": "The store works", "next": "Write the server"})))
            self.assertIn("holon confirm D-001", text(await s.call_tool("holon_propose_decision", {"title": "Markdown files", "decision": "Files win", "why": "Readable"})))
            self.assertTrue((await s.call_tool("holon_get", {"id": "X-1"})).isError)
        asyncio.run(session(self.root, "agent-a", first))
        self.assertEqual((self.h.get("D-001")["status"], self.h.get("G-001")["updated_by"]), ("proposed", "agent-a"))
        self.h.decide("D-001", True, "human")
        asked = []

        async def elicit(ctx, params):
            asked.append(params.message)
            return types.ElicitResult(action="accept", content={"confirm": True, "note": "fine"})

        async def second(s):  # this client can show the person a dialog
            brief = text(await s.call_tool("holon_brief", {}))
            self.assertIn("The store works", brief)
            self.assertIn("D-001 Markdown files", brief)
            self.assertIn("in force now", text(await s.call_tool("holon_propose_decision", {"title": "Markdown plus index", "decision": "d", "why": "speed", "supersedes": "D-001"})))
        asyncio.run(session(self.root, "agent-b", second, elicit))
        self.assertEqual(len(asked), 1)
        self.assertEqual((self.h.get("D-002")["status"], self.h.get("D-001")["status"]), ("confirmed", "superseded"))
        self.assertIn("dialog in agent-b", self.h.get("D-002")["decided_by"])
        self.assertLessEqual({"agent-a", "agent-b", "human"}, {t["actor"] for t in self.h.trace(50)})

    def test_undecided_stays_a_proposal(self):
        async def elicit(ctx, params):
            return types.ElicitResult(action="decline")

        async def agent(s):
            self.assertIn("stays a proposal", text(await s.call_tool("holon_propose_decision", {"title": "t", "decision": "d", "why": "w"})))
        asyncio.run(session(self.root, "agent-c", agent, elicit))
        self.assertEqual(self.h.get("D-001")["status"], "proposed")

    def test_charter_needs_the_person(self):
        async def agent(s):
            self.assertIn("Not written yet", text(await s.call_tool("holon_brief", {})))
            await s.call_tool("holon_propose_charter", {"why": "From the README", "intent": "## Goal\nSell socks", "rules": ["Tests first", "- No new dependencies"]})
        asyncio.run(session(self.root, "agent-d", agent))
        self.assertEqual((self.h.intent()[1].strip(), self.h.rules()), ("", []))
        self.assertIn("Sell socks", render_pending(self.h))
        old = self.h.boundaries()
        self.h.decide("D-001", True, "human")
        self.assertEqual((self.h.intent()[1].strip(), self.h.rules(), self.h.boundaries()), ("## Goal\nSell socks", ["Tests first", "No new dependencies"], old))
        self.assertEqual(self.h.title, "shop")


class IdleTest(Base):
    def test_no_ledger_no_tools(self):
        async def agent(s):
            return [t.name for t in (await s.list_tools()).tools]
        self.assertEqual(asyncio.run(session(self.root, "codex", agent)), [])


class StoreTest(Base):
    def setUp(self):
        super().setUp()
        self.h = Holon.init(self.root)

    def test_only_proposals_can_be_decided(self):
        d = self.h.propose_decision("a", "t", "d", "w")
        with self.assertRaises(HolonError):
            self.h.propose_decision("a", "t2", "d", "w", supersedes=d["id"])
        self.h.decide(d["id"], True, "human")
        with self.assertRaises(HolonError):
            self.h.decide(d["id"], False, "human")

    def test_goal_tree_has_no_loops(self):
        a = self.h.update_goal("x", title="A")
        b = self.h.update_goal("x", title="B", parent=a["id"])
        with self.assertRaises(HolonError):
            self.h.update_goal("x", id=a["id"], parent=b["id"])

    def test_answering(self):
        b = self.h.escalate("a", "Publish?", "The trailer is ready", "yes / no", "no")
        self.h.answer(b["id"], "human", "not yet")
        got = self.h.get(b["id"])
        self.assertEqual((got["status"], got["_sections"]["answer"]), ("answered", "not yet"))

    def test_folders_inherit_boundaries(self):
        kid = Holon.init(self.root / "art", "Art")
        self.assertIn('(inherited from "shop")', render_brief(kid))

    def test_own_headings_survive_an_update(self):
        self.h.update_goal("x", title="A", now_text="one")
        p = self.root / ".holon/goals/G-001.md"
        p.write_text(p.read_text() + "\n## Links\nhttps://example.com\n")
        self.h.update_goal("x", id="G-001", now_text="two")
        self.assertIn("## Links\nhttps://example.com", p.read_text())
        self.assertNotIn("one", p.read_text().split("---", 2)[2])

    def test_empty_folders_lost_by_git(self):
        for d in ("goals", "decisions", "briefs"):
            (self.root / ".holon" / d).rmdir()
        self.assertEqual(self.h.update_goal("x", title="A")["id"], "G-001")
        self.assertIn("G-001", render_brief(self.h))

    def test_many_writers(self):
        code = "import sys; from holon.ledger.store import Holon; h = Holon(sys.argv[1]); [h.update_goal('x', title='t') for _ in range(5)]"
        ps = [subprocess.Popen([sys.executable, "-c", code, str(self.root)]) for _ in range(4)]
        self.assertEqual([p.wait(60) for p in ps], [0] * 4)
        self.assertEqual(len(self.h.goals()), 20)


class LanguageTest(Base):
    def test_chinese_ledger(self):
        h = Holon.init(self.root, "小店", lang="zh")
        h.update_goal("x", title="上线", now_text="写完了", next_text="发布")
        body = (self.root / ".holon/goals/G-001.md").read_text("utf-8")
        self.assertIn("## 现状\n写完了", body)
        self.assertEqual(h.get("G-001")["_sections"], {"now": "写完了", "next": "发布"})
        self.assertIn("局面简报 · 小店", render_brief(h))

    def test_ledger_from_before_languages(self):
        h = Holon.init(self.root, "小店", lang="zh")
        p = self.root / ".holon/intent.md"
        p.write_text(p.read_text("utf-8").replace("lang: zh\n", ""), "utf-8")
        self.assertEqual(h.lang, "zh")


class CliTest(Base):
    def cli(self, *a, code=0, **env):
        r = subprocess.run([sys.executable, "-m", "holon", *a], capture_output=True, text=True, cwd=self.root, stdin=subprocess.DEVNULL,
                           env={**os.environ, "HOME": str(self.root.parent), "HOLON_OFFICE_HOME": str(self.root.parent / "data"), **env})
        self.assertEqual(r.returncode, code, r.stderr)
        return r.stdout + r.stderr

    def test_everyday_commands(self):
        self.assertIn("holon init", self.cli("status", code=1))
        Holon.init(self.root)
        self.cli("goal", "--title", "Ship", "--status", "doing")
        self.assertIn("G-001 Ship", self.cli("status"))
        self.assertIn("项目", self.cli("--help", HOLON_LANG="zh"))
        self.assertIn("Nothing is waiting", self.cli("pending"))
        self.assertIn("holon.init", json.loads((self.root / ".holon/trace.jsonl").read_text().splitlines()[0])["action"])


if __name__ == "__main__":
    unittest.main()
