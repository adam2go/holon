"""The office backend. All three vendors are fake programs: no network, no quota."""
import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

FAKE = str(Path(__file__).with_name("fake_agents.py"))
os.environ["HOLON_LANG"] = "en"
for k in ("CLAUDE", "CODEX", "ANTIGRAVITY"):
    os.environ[f"HOLON_{k}_BIN"] = FAKE

from starlette.testclient import TestClient  # noqa: E402

from holon.ledger.store import Holon  # noqa: E402
from holon.office import editors, server, sessions, upkeep  # noqa: E402
from holon.office.config import Config, ConfigError  # noqa: E402
from holon.office.jobs import JobError, Jobs  # noqa: E402


def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat().replace("+00:00", "Z")


class Base(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.tmp = Path(os.path.realpath(t.name))
        self.home, self.proj, self.user = self.tmp / "data", self.tmp / "proj", self.tmp / "user"
        for d in (self.home, self.proj, self.user):
            d.mkdir()

    def until(self, f, sec=8):
        end = time.time() + sec
        while time.time() < end:
            if f():
                return
            time.sleep(0.02)
        self.fail("timed out")


class ConfigTest(Base):
    def test_broken_file_is_kept(self):
        (self.home / "config.json").write_text("{broken")
        c = Config(self.home)
        self.assertIn("kept as", c.notice)
        self.assertEqual(len(list(self.home.glob("config.broken-*"))), 1)

    def test_bad_values_fall_back_one_by_one(self):
        (self.home / "config.json").write_text(json.dumps({"limit": 99, "editor": "rm -rf", "agents": {"claude": {"mode": "yolo", "model": "opus"}, "BAD NAME": {"command": "x"}}, "ui": {"sound": "yes", "me": {"color": "red"}}}))
        d = Config(self.home).get()
        self.assertEqual((d["limit"], d["editor"], d["agents"]["claude"]["mode"], d["agents"]["claude"]["model"]), (12, "vscode", "edit", "opus"))
        self.assertNotIn("BAD NAME", d["agents"])
        self.assertTrue(d["ui"]["sound"])
        self.assertTrue(d["ui"]["me"]["color"].startswith("#"))

    def test_add_project_rules(self):
        c = Config(self.home)
        for bad in ("", "relative", "/", str(Path.home()), str(self.tmp / "none")):
            with self.assertRaises(ConfigError):
                c.add_project(bad)
        c.add_project(str(self.proj))
        self.assertEqual(Config(self.home).get()["projects"][0]["path"], str(self.proj))
        self.assertEqual((self.home / "config.json").stat().st_mode & 0o777, 0o600)

    def test_custom_agent(self):
        c = Config(self.home)
        with self.assertRaises(ConfigError):
            c.patch({"agents": {"gemini": {"command": "'unclosed"}}})
        c.patch({"agents": {"gemini": {"command": "gemini --acp", "label": "Gemini"}}})
        self.assertEqual(c.get()["agents"]["gemini"]["kind"], "acp")
        with self.assertRaises(ConfigError):
            c.patch({"agents": {"claude": None}})
        c.patch({"projects": [{"path": "/a", "name": "Ann"}, {"path": "/b"}]})
        c.patch({"order": ["/c", "/b", "/b", 3]})
        self.assertEqual([(p["path"], p["name"]) for p in c.get()["projects"]], [("/c", ""), ("/b", ""), ("/a", "Ann")])


class JobsTest(Base):
    def setUp(self):
        super().setUp()
        self.cfg, self.events = Config(self.home), []
        self.jobs = Jobs(self.cfg, lambda k, d: self.events.append((k, d)), self.home)
        self.addCleanup(self.jobs.shutdown)

    def say(self, fam, text, **k):
        return self.jobs.say(str(self.proj), fam, text, **k)

    def idle(self, j):
        self.until(lambda: not j.busy)

    def test_claude_approve_diff_and_context(self):
        j = self.say("claude", "change it")
        self.until(lambda: j.asks)
        a = next(iter(j.asks.values()))
        self.assertEqual((a["what"], a["title"]), ("approve", "Wants to change a file"))
        self.assertIn("-a\n+b", a["diff"])
        self.jobs.decide(j.id, a["id"], "session")
        self.idle(j)
        act = next(x for t in j.talk for x in t["acts"] if x["k"] == "type")
        self.assertIn("+b", act["diff"])
        self.assertIn('"destination": "session"', j.talk[-1]["t"])  # Only valid for this session, no settings file is written
        self.until(lambda: j.s.ctx == (1000, 10000))
        self.assertEqual(j.s.turn, "done")
        with self.assertRaises(JobError):
            self.jobs.decide(j.id, a["id"], "allow")
        self.assertIn("brand_new_thing", j.driver.unknown)  # A message type a newer version might add: skipped, name noted
        self.assertTrue(any(k == "ev" and d["k"] == "delta" for k, d in self.events))
        self.assertTrue(any(k == "ev" and d["k"] == "think" and d["text"] for k, d in self.events))

    def test_deny(self):
        j = self.say("claude", "change it")
        self.until(lambda: j.asks)
        self.jobs.decide(j.id, "p1", "deny", "not yet")
        self.idle(j)
        self.assertTrue(next(x for t in j.talk for x in t["acts"] if x["k"] == "type")["err"])

    def test_talk_survives_restart_and_resumes(self):
        j = self.say("claude", "hello")
        self.idle(j)
        self.jobs.shutdown()
        again = Jobs(self.cfg, home=self.home)
        self.addCleanup(again.shutdown)
        k = again.by_sid("claude", "c-1")
        self.assertEqual([t["t"] for t in k.talk], ["hello", "got: hello"])
        k2 = again.say(str(self.proj), "claude", "again", sid="c-1")
        self.assertIs(k, k2)
        self.assertIn("--resume", k.driver.proc.args)
        self.until(lambda: not k.busy)

    def test_steer_queue_and_stop(self):
        j = self.say("codex", "slow please")
        self.until(lambda: j.caps.get("steer") and j.driver.turn_id)
        self.say("codex", "turn left", sid=j.id)
        self.idle(j)
        self.assertEqual(j.talk[-1]["t"], "steered: turn left")
        self.say("codex", "slow", sid=j.id)
        self.until(lambda: j.driver.turn_id)
        self.say("codex", "queued one", sid=j.id, when="after")
        self.assertEqual(j.view()["queue"], ["queued one"])
        self.jobs.stop(j.id)
        self.idle(j)
        self.assertEqual((j.s.turn, j.queue), ("stop", []))

    def test_queue_runs_after(self):
        j = self.say("agy", "do things")
        self.until(lambda: j.asks)
        self.say("agy", "next one", sid=j.id)  # No steering here, so it is queued
        self.assertEqual(len(j.queue), 1)
        self.jobs.decide(j.id, "r1", "allow")
        self.until(lambda: not j.queue and j.asks)
        self.jobs.decide(j.id, "r1", "allow")
        self.idle(j)
        self.assertEqual([t["t"] for t in j.talk if t["who"] == "you"], ["do things", "next one"])

    def test_codex_command_output_and_no_leak_from_helper(self):
        j = self.say("codex", "Run the tests")
        self.until(lambda: j.asks)
        self.assertEqual(j.driver.turn_id, "u")  # The helper's turn did not get mixed in
        self.jobs.decide(j.id, "q1", "session")
        self.idle(j)
        a = next(x for t in j.talk for x in t["acts"] if x["k"] == "test")
        self.assertEqual((a["out"], a["t"]), ("1 passed\n", "Run the tests"))
        self.assertEqual((j.talk[-1]["t"], j.s.ctx), ("acceptForSession", (50, 200)))
        self.jobs.do(j.id, "review")
        self.idle(j)
        self.assertEqual(j.talk[-1]["t"], "no problems")

    def test_agy_plan_title_diff(self):
        j = self.say("agy", "do things")
        self.until(lambda: j.asks)
        self.assertIn("+b", next(iter(j.asks.values()))["diff"])
        self.assertEqual((j.s.title, j.s.todo), ("A good title", {"done": 1, "total": 2, "now": "two"}))
        self.jobs.decide(j.id, "r1", "allow")
        self.idle(j)
        self.assertIn("+b", next(x for t in j.talk for x in t["acts"] if x["k"] == "type")["diff"])
        self.assertEqual((j.talk[-1]["t"], j.s.ctx), ("chose yes", (3, 9)))

    def test_crash_limit_and_cap(self):
        j = self.say("claude", "crash")
        self.idle(j)
        self.assertEqual(j.s.turn, "fail")
        self.assertIn("boom", j.error)
        self.assertNotIn("abcdef", j.error)  # Secrets in error texts are masked
        k = self.say("claude", "quota")
        self.idle(k)
        self.assertEqual(k.s.turn, "limit")
        self.cfg.patch({"limit": 1})
        s = self.say("codex", "slow")
        with self.assertRaises(JobError):
            self.say("claude", "no room")
        self.jobs.stop(s.id)
        self.idle(s)

    def test_switch_mode_and_model(self):
        j = self.say("claude", "hello")
        self.idle(j)
        d = j.driver
        self.jobs.tune(j.id, mode="ask")
        self.assertIs(j.driver, d)  # On the spot, without a restart
        self.jobs.tune(j.id, model="opus", effort="high")
        self.assertIsNone(j.driver)
        self.say("claude", "go on", sid=j.sid)
        self.assertIn("opus", j.driver.proc.args)
        self.assertIn("manual", j.driver.proc.args)
        self.idle(j)
        self.jobs.tune(j.id, model="")  # Back to the default
        self.assertEqual((j.model, j.effort), ("", ""))
        self.jobs.say(str(self.proj), "claude", "again", sid=j.sid)
        self.assertNotIn("opus", j.driver.proc.args)
        self.idle(j)

    def test_helper_asks_after_owner_is_done(self):
        j = self.say("claude", "do it in the background")
        self.until(lambda: j.asks)
        self.idle(j)
        a, = j.asks.values()
        self.assertEqual((a["title"], a["detail"], j.s.ask["id"]), ("Helper: Wants to run a command", "ls", "k1"))
        j.used = 0
        self.jobs.sweep()  # The helper is still waiting, so the program must stay
        self.assertIsNotNone(j.driver)
        self.jobs.decide(j.id, "k1", "allow")
        self.until(lambda: j.s.said == "helper allow" and not j.busy)
        self.assertEqual((j.asks, j.s.ask), ({}, None))
        j.used, j.kids = 0, 1
        self.jobs.sweep()
        self.assertIsNotNone(j.driver)
        self.jobs.stop(j.id)  # With only background helpers left, stopping means closing its program
        self.assertEqual((j.driver, j.s.turn), (None, "stop"))

    def test_missing_program(self):
        self.cfg.patch({"agents": {"ghost": {"command": "no-such-program --acp"}}})
        with self.assertRaises(JobError):
            self.say("ghost", "are you there")


class SessionsTest(Base):
    """A fake home directory with records in each vendor's own format."""

    def write(self, p, rows):
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))

    def test_claude_helpers(self):
        now = time.time()
        d = self.user / ".claude" / "projects" / "x"
        say = lambda t, b, **k: {"type": "assistant", "timestamp": iso(t), "cwd": str(self.proj), "message": {"content": b, "stop_reason": k.pop("stop", "tool_use")}, **k}  # noqa: E731
        self.write(d / "s1.jsonl", [{"type": "user", "timestamp": iso(now - 30), "cwd": str(self.proj), "message": {"content": "something big"}}, say(now - 20, [{"type": "tool_use", "id": "a", "name": "Agent", "input": {"description": "look it up"}}])])
        self.write(d / "s1" / "subagents" / "agent-1.jsonl", [{"type": "user", "isSidechain": True, "timestamp": iso(now - 19), "message": {"content": "look"}}, say(now - 5, [{"type": "tool_use", "id": "b", "name": "WebSearch", "input": {"query": "weather"}}], isSidechain=True)])
        (d / "s1" / "subagents" / "agent-1.meta.json").write_text(json.dumps({"description": "look it up", "agentType": "Explore"}))
        w = sessions.Watcher(self.user)
        s, = w.scan(now)
        h, = s.helpers
        v = h.view(now)
        self.assertEqual((v["state"], v["task"], v["role"], v["act"]["k"]), ("run", "look it up", "Explore", "web"))
        self.assertEqual(s.steps, 1)  # A helper's actions do not count as its owner's
        with open(d / "s1" / "subagents" / "agent-1.jsonl", "a") as f:
            f.write(json.dumps(say(now, [{"type": "text", "text": "sunny"}], stop="end_turn", isSidechain=True)) + "\n")
        w.scan(now)
        self.assertEqual(h.state(now), "done")
        h.s.turn = "run"
        self.assertEqual(h.state(now), "run")
        h.cut = now + 1
        self.assertEqual(h.state(now), "gone")
        h.s.turn, h.cut = "done", 0
        self.assertEqual(w.scan(now + 400)[0].helpers, [])  # Leaves a while after handing in

    def test_new_record_without_project_yet(self):
        now, f = time.time(), self.user / ".claude" / "projects" / "x" / "s1.jsonl"
        self.write(f, [{"type": "session-owner"}])  # Just started, the project is not written yet
        w = sessions.Watcher(self.user)
        self.assertEqual(w.scan(now), [])
        with open(f, "a") as o:
            o.write(json.dumps({"type": "user", "timestamp": iso(now), "cwd": str(self.proj), "message": {"content": "begin"}}) + "\n")
        s, = w.scan(now)
        self.assertEqual((s.cwd, s.told), (str(self.proj), "begin"))

    def test_claude_steer_is_kept(self):
        f = self.user / "s.jsonl"
        q = lambda t, kind="human": {"type": "attachment", "timestamp": iso(2), "attachment": {"type": "queued_command", "commandMode": "prompt", "origin": {"kind": kind}, "prompt": [{"type": "text", "text": t}]}}  # noqa: E731
        self.write(f, [{"type": "user", "timestamp": iso(1), "message": {"content": "begin"}}, q("another idea"), q("<task-notification>x"), q("helper hands in", "agent")])
        self.assertEqual([t["t"] for t in sessions.transcript("claude", str(f))], ["begin", "another idea"])

    def test_antigravity_steps_and_helper(self):
        import sqlite3
        now, base = time.time(), self.user / ".gemini" / "antigravity-cli"
        log = lambda i: base / "brain" / i / ".system_generated" / "logs" / "transcript.jsonl"  # noqa: E731
        self.write(log("p"), [{"type": "USER_INPUT", "status": "DONE", "created_at": iso(now - 9), "step_index": 0, "content": "<USER_REQUEST>\nbuild the page\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>"},
                              {"type": "PLANNER_RESPONSE", "status": "DONE", "created_at": iso(now - 5), "step_index": 1, "content": "begin", "tool_calls": [{"name": "run_command", "args": {"CommandLine": '"npm run build"'}}, {"name": "update_steps", "args": {"steps": "[{\"title\":\"one\",\"status\":\"done\"}]"}}]}])
        self.write(log("k"), [{"type": "PLANNER_RESPONSE", "status": "DONE", "created_at": iso(now - 2), "step_index": 1, "tool_calls": [{"name": "read_file", "args": {"Path": '"/x/a.txt"'}}]}])
        self.write(base / "brain" / "p" / ".system_generated" / "subagents" / "k.json", [{"subagentDescriptor": {"typeName": "research", "role": "the reader"}}])
        c = sqlite3.connect(base / "conversation_summaries.db")
        cols = "conversation_id,title,step_count,last_modified_time,workspace_uris,nesting_depth,non_top_level,not_fully_idle,has_waiting_steps,killed,parent_conversation_id,agent_name"
        c.execute(f"create table conversation_summaries ({cols})")
        for r in (("p", "build the page", 2, iso(now - 2), json.dumps([f"file://{self.proj}"]), 0, 0, 1, 0, 0, "", ""), ("k", "", 1, iso(now - 2), "[]", 1, 1, 1, 0, 0, "p", "research")):
            c.execute(f"insert into conversation_summaries values ({','.join('?' * 12)})", r)
        c.commit()
        c.close()
        s, = sessions.Watcher(self.user).scan(now)
        self.assertEqual((s.told, s.acts[-1]["k"], s.todo["total"], s.turn, s.quiet), ("build the page", "build", 1, "run", False))
        v = s.helpers[0].view(now)
        self.assertEqual((v["task"], v["act"]["t"], v["state"]), ("the reader", "Read a.txt", "run"))
        self.assertEqual([t["who"] for t in sessions.transcript("agy", s.path)], ["you", "it"])

    def test_actions(self):
        for cmd, k in (("npm test", "test"), ("git commit -m x", "git"), ("git status", "read"), ("uv add httpx", "fetch"), ("cd a && node b.js", "run"), ("rg foo", "find")):
            self.assertEqual(sessions.command(cmd)[0], k, cmd)


class UpkeepTest(Base):
    def test_check_and_version_change(self):
        u = upkeep.Upkeep(Config(self.home))
        u.look()
        v = u.view()
        for k in ("claude", "codex", "agy"):
            self.assertTrue(v[k]["ok"], (k, v[k]))
            self.assertTrue(v[k]["models"], k)
        self.assertNotIn("example.com", (self.home / "agents.json").read_text())  # No e-mail address is stored
        at = v["claude"]["checked"]
        u.look()
        self.assertEqual(u.view()["claude"]["checked"], at)  # Unchanged, so no second check
        with mock.patch.dict(os.environ, FAKE_VERSION="2.0.0", FAKE_OLD="1"):
            u.look()
        v = u.view()["claude"]
        self.assertEqual((v["version"], v["was"], v["ok"]), ("2.0.0", "1.0.0", False))  # The new version does not shake hands, and we say so
        self.assertTrue(u.view()["codex"]["ok"])  # The others are not affected

    def test_update_runs_vendor_command(self):
        u = upkeep.Upkeep(Config(self.home))
        self.assertEqual(u.update("claude"), "")
        self.until(lambda: not u.busy and u.view()["claude"]["log"])
        log = u.view()["claude"]["log"]
        self.assertIn("updated", log)
        self.assertNotIn("abcdef", log)


class ServerTest(Base):
    def setUp(self):
        super().setUp()
        self.o = server.Office(self.home, self.user)
        self.o.cfg.add_project(str(self.proj))
        c = TestClient(server.build(self.o, 4320), base_url="http://127.0.0.1:4320")
        c.__enter__()
        self.addCleanup(c.__exit__, None, None, None)
        self.c = c
        c.headers["x-holon-token"] = self.o.token

    def post(self, path, **q):
        return self.c.post("/api/" + path, json=q)

    def test_guard(self):
        self.assertEqual(self.c.get("/api/settings", headers={"x-holon-token": "wrong"}).status_code, 401)
        self.assertEqual(self.c.get("/api/settings", headers={"host": "evil.com"}).status_code, 403)
        self.assertEqual(self.c.get("/api/settings", headers={"origin": "https://evil.com"}).status_code, 403)
        self.assertEqual(self.c.get("/api/settings").status_code, 200)
        self.assertEqual(self.c.get("/../server.py").status_code, 404)
        self.assertEqual(self.c.get("/api/health").json()["app"], "holon-office")
        self.assertEqual((self.home / "token").stat().st_mode & 0o777, 0o600)

    def test_only_known_projects_and_safe_files(self):
        (self.proj / "a.md").write_text("hello token=abcdef123456")
        (self.proj / ".env").write_text("X=1")
        (self.tmp / "out.txt").write_text("outside")
        get = lambda path, project=None: self.c.get("/api/file", params={"project": project or str(self.proj), "path": path})  # noqa: E731
        self.assertEqual(get("a.md").json()["text"], "hello ••••")
        for bad in (".env", "../out.txt", "none"):
            self.assertEqual(get(bad).status_code, 400, bad)
        self.assertTrue(server.SECRETS.search("C:\\shop\\.env.local"))
        self.assertEqual(get("a.md", str(self.tmp)).status_code, 400)
        self.assertEqual(self.post("say", project=str(self.tmp), family="claude", text="hi").status_code, 400)
        self.assertEqual(self.c.get("/api/image", params={"path": str(self.proj / "a.md")}).status_code, 400)

    def test_dispatch_from_page(self):
        r = self.post("say", project=str(self.proj), family="claude", text="change it", seat="claude2").json()
        j = self.o.jobs.get(r["job"])
        self.until(lambda: j.asks)
        room = self.o.snapshot(force=True)["projects"][0]
        a, = room["agents"]
        self.assertEqual((a["id"], a["state"], a["job"]["asks"][0]["title"]), ("claude2", "ask", "Wants to change a file"))
        w = self.c.get("/api/pulse").json()
        self.assertEqual((w["work"], w["waits"][0]["root"], "a.txt" in w["waits"][0]["text"]), (0, str(self.proj), True))
        self.assertEqual(self.post("decide", job=j.id, ask="p1", choice="allow").status_code, 200)
        self.until(lambda: not j.busy)
        t = self.c.get("/api/talk", params={"project": str(self.proj), "sid": j.sid}).json()
        self.assertEqual([x["who"] for x in t["talk"]], ["you", "it", "it"][:len(t["talk"])])
        self.assertEqual(self.post("decide", job=j.id, ask="p1", choice="allow").json()["error"], "This is no longer waiting for an answer.")

    def test_looks_and_seen_follow_you_everywhere(self):
        r = self.post("say", project=str(self.proj), family="claude", text="hello").json()
        j = self.o.jobs.get(r["job"])
        self.until(lambda: not j.busy)
        who = lambda: self.o.snapshot(force=True)["projects"][0]["agents"][0]  # noqa: E731
        a = who()
        self.assertEqual((a["state"], type(a["face"])), ("done", int))
        self.assertEqual(self.post("seen", project=str(self.proj), id=a["id"]).status_code, 200)
        b = who()
        self.assertEqual((b["state"], b["face"]), ("rest", a["face"]))
        again = server.Office(self.home, self.user)  # Looks and "seen" marks survive a restart
        self.addCleanup(again.jobs.shutdown)
        c = again.snapshot(force=True)["projects"][0]["agents"]
        self.assertEqual([(x["state"], x["face"]) for x in c if x["id"] == a["id"]], [("rest", a["face"])] if c else [])

    def test_jump_to_editor(self):
        r = self.post("say", project=str(self.proj), family="claude", text="hello").json()
        j = self.o.jobs.get(r["job"])
        self.until(lambda: not j.busy)
        self.o.snapshot(force=True)
        with mock.patch.object(editors, "_run", return_value=True) as run, mock.patch.object(editors, "cli", return_value="/x/code"), mock.patch.object(editors.time, "sleep"), mock.patch.object(editors.sys, "platform", "darwin"):
            self.assertEqual(self.post("goto", project=str(self.proj), sid=j.sid).status_code, 200)
            self.assertEqual([c.args[0] for c in run.call_args_list], [["/x/code", str(self.proj)], ["open", "vscode://anthropic.claude-code/open?session=c-1"]])

    def test_refuses_session_busy_elsewhere(self):
        f = self.user / ".claude" / "projects" / "x" / "s9.jsonl"
        f.parent.mkdir(parents=True)
        f.write_text(json.dumps({"type": "user", "timestamp": iso(time.time()), "cwd": str(self.proj), "message": {"content": "opened in the editor"}}) + "\n")
        self.o.snapshot(force=True)
        self.assertIn("busy elsewhere", self.post("say", project=str(self.proj), family="claude", sid="s9", text="one more thing").json()["error"])

    def test_changes(self):
        g = lambda *a: subprocess.run(["git", "-C", str(self.proj), "-c", "user.name=t", "-c", "user.email=t@t", *a], check=True, capture_output=True)  # noqa: E731
        self.assertFalse(self.c.get("/api/changes", params={"project": str(self.proj)}).json()["git"])
        g("init", "-q")
        (self.proj / "a.txt").write_text("1\n")
        g("add", ".")
        g("commit", "-qm", "x")
        (self.proj / "a.txt").write_text("2\n")
        (self.proj / "新.txt").write_text("n")
        d = {f["p"]: f for f in self.c.get("/api/changes", params={"project": str(self.proj)}).json()["files"]}
        self.assertIn("-1\n+2", d["a.txt"]["diff"])
        self.assertEqual(d["新.txt"]["s"], "new")

    def test_holon_buttons(self):
        h = Holon.init(self.proj, "Test", "me")
        d = h.propose_decision("claude", "Use blue", "blue", "looks good")
        room = self.o.snapshot(force=True)["projects"][0]
        self.assertEqual(room["pend"][0]["id"], d["id"])
        self.assertEqual(self.post("holon/decide", project=str(self.proj), id=d["id"], yes=True).status_code, 200)
        self.assertEqual(h.get(d["id"])["status"], "confirmed")
        self.assertEqual(self.o.snapshot(force=True)["projects"][0]["pend"], [])

    def test_upload(self):
        self.assertEqual(self.c.post("/api/upload", content=b"<svg/>").status_code, 400)
        p = self.c.post("/api/upload", content=b"\x89PNG....").json()["path"]
        self.assertTrue(p.startswith(str(self.home / "files")))
        self.assertEqual(self.c.get("/api/image", params={"path": p}).status_code, 200)

    def test_settings_roundtrip(self):
        r = self.post("config", agents={"claude": {"model": "opus"}}, ui={"me": {"name": "Sam"}}).json()
        self.assertEqual((r["config"]["agents"]["claude"]["model"], r["config"]["ui"]["me"]["name"]), ("opus", "Sam"))
        self.assertEqual(self.c.post("/api/config", content=b"[1]").status_code, 400)
        rows = self.c.get("/api/browse", params={"path": str(self.tmp)}).json()["rows"]
        self.assertTrue(next(r for r in rows if r["name"] == "proj")["on"])

    def test_doctor(self):
        d = self.c.get("/api/doctor").json()
        self.assertIn("agents", d)


class RunTest(Base):
    """Starts a real process: pushing, single instance, closing."""

    def test_process(self):
        env = {**os.environ, "HOLON_OFFICE_HOME": str(self.home), "HOME": str(self.user)}
        run = lambda *a: subprocess.run([sys.executable, "-m", "holon", "office", *a], env=env, capture_output=True, text=True, timeout=30)  # noqa: E731
        with socket.socket() as s:  # any free port, so two test runs do not meet
            s.bind(("127.0.0.1", 0))
            free = str(s.getsockname()[1])
        p = subprocess.Popen([sys.executable, "-m", "holon", "office", "--no-open", "--port", free], env=env, stdout=subprocess.PIPE, text=True)
        self.addCleanup(lambda: (p.kill(), p.wait(), p.stdout.close()) if p.poll() is None else p.stdout.close())
        self.until(lambda: server.running(self.home), 15)
        port = server.running(self.home)["port"]
        self.assertIn("already open", run("--no-open").stdout)
        import urllib.request
        rq = urllib.request.Request(f"http://127.0.0.1:{port}/api/stream", headers={"X-Holon-Token": (self.home / "token").read_text()})
        with urllib.request.urlopen(rq, timeout=5) as r:
            self.assertEqual(r.readline(), b"event: state\n")
            self.assertIn("projects", json.loads(r.readline()[6:]))
            self.assertIn("is closed", run("stop").stdout)  # Closes in time even while someone is connected
        self.assertEqual(p.wait(10), 0)
        self.assertFalse((self.home / "run.json").exists())


class EditorsTest(unittest.TestCase):
    def test_open_stays_inside(self):
        with mock.patch.object(editors, "_run") as r, tempfile.TemporaryDirectory() as d:
            self.assertFalse(editors.open_in("vscode", d, "../../etc/hosts"))
            self.assertFalse(editors.open_url("file:///etc/passwd"))
            r.assert_not_called()

    @unittest.skipUnless((editors.PLUGIN / "package.json").exists(), "the extension is missing")
    def test_vsix(self):
        z = zipfile.ZipFile(io.BytesIO(editors.vsix()))
        self.assertIn("extension/package.json", z.namelist())
        self.assertIn("[Content_Types].xml", z.namelist())
        self.assertIn("extension/l10n/bundle.l10n.zh-cn.json", z.namelist())
        self.assertNotIn("%", z.read("extension.vsixmanifest").decode())  # Texts filled in


if __name__ == "__main__":
    unittest.main()
