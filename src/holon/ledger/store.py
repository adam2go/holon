"""The data: a Holon is a folder with a .holon/ directory inside.

The Markdown files in .holon/ are the only source of truth. People can read them, edit them, and keep them in git.

  intent.md           what the project is for (people decide; agents may only propose)
  boundaries.md       what agents must ask about first (same)
  rules.md            how to work here (same)
  goals/G-xxx.md      goals and progress, "how far did we get" (agents write directly)
  decisions/D-xxx.md  decisions, "what did we settle on" (agents propose, a person confirms)
  briefs/B-xxx.md     questions handed to a person
  trace.jsonl         activity log, append-only

Section headings follow the language of the ledger. In code they always have the English keys in HEADINGS.
"""
from __future__ import annotations

import contextlib
import datetime as _dt
import json
import os
import re
from pathlib import Path

from ..i18n import CJK, current, tr, tr_in

DIRNAME = ".holon"
GOAL_STATUS = ("todo", "doing", "blocked", "done", "dropped")
KIND_DIR = {"G": "goals", "D": "decisions", "B": "briefs"}
HEADINGS = {  # key: (English, Chinese)
    "now": ("Now", "现状"), "next": ("Next", "下一步"),
    "decision": ("Decision", "决定"), "why": ("Why", "为什么"), "alternatives": ("Options considered", "考虑过的其他选项"),
    "question": ("Question", "问题"), "options": ("Options", "选项"), "recommendation": ("Recommendation", "建议"),
    "answer": ("Answer", "回答"), "confirm_note": ("Note", "确认备注"), "reject_note": ("Reason", "驳回理由"),
    "intent": ("Intent", "意图"), "boundaries": ("Boundaries", "边界"), "rules": ("Rules", "规则"),
}
_KEY = {name.lower(): k for k, names in HEADINGS.items() for name in names}
CHARTER = ("intent", "boundaries", "rules")
DEFAULT_BOUNDARIES = (
    "Publishing, deploying or pushing anything outside this computer",
    "Deleting files or data that cannot be restored",
    "Changing settings outside this project",
)


class HolonError(Exception):
    """An error whose text can be shown to the caller, agent or person, as it is."""


def now() -> str:
    return _dt.datetime.now().astimezone().isoformat(timespec="seconds")


# ---------------------------------------------------------------- File format

_SPECIAL_START = tuple("-[{>|*&!%@`'\"#?,")


def _q(v) -> str:
    s = " ".join(str(v).split("\n")).strip()
    if not s or s.startswith(_SPECIAL_START) or ":" in s or "#" in s:
        return json.dumps(s, ensure_ascii=False)
    return s


def _unq(s: str) -> str:
    s = s.strip()
    if len(s) >= 2 and s[0] == s[-1] == '"':
        try:
            return json.loads(s)
        except ValueError:
            return s[1:-1]
    return s


def parse_doc(text: str) -> tuple[dict, str]:
    """Splits front matter (one `key: value` per line, nothing nested) from the body."""
    if text.startswith("---\n"):
        end = text.find("\n---\n", 3)
        if end != -1:
            meta = {}
            for line in text[4:end].splitlines():
                k, sep, v = line.partition(":")
                if sep and k.strip() and not k.lstrip().startswith("#"):
                    meta[k.strip()] = _unq(v)
            return meta, text[end + 5:].lstrip("\n")
    return {}, text


def dump_doc(meta: dict, body: str) -> str:
    head = ["---"] + [f"{k}: {_q(v)}" for k, v in meta.items() if v not in (None, "")] + ["---"]
    return "\n".join(head) + "\n\n" + body.strip() + "\n"


def sections(body: str) -> dict:
    """Splits a body at its level-2 headings: {"now": "...", "next": "..."}. Known headings, in either language,
    get their key; others keep their own text. Anything before the first heading is under ""."""
    out, cur, buf = {}, "", []
    for line in body.splitlines():
        m = re.match(r"^##\s+(.+?)\s*$", line)
        if m:
            if cur or "\n".join(buf).strip():
                out[cur] = "\n".join(buf).strip()
            cur, buf = _KEY.get(m[1].lower(), m[1]), []
        else:
            buf.append(line)
    if cur or "\n".join(buf).strip():
        out[cur] = "\n".join(buf).strip()
    return out


def heading(key: str, lang: str) -> str:
    return HEADINGS[key][lang == "zh"] if key in HEADINGS else key


def build_body(pairs, lang: str) -> str:
    return "\n\n".join(f"## {heading(h, lang)}\n{t.strip()}" for h, t in pairs if t and str(t).strip())


def _meta_only(rec: dict) -> dict:
    return {k: v for k, v in rec.items() if not k.startswith("_")}


def _bullets(text: str) -> list[str]:
    return [m[1].strip() for m in re.finditer(r"^\s*[-*]\s+(.+)$", text or "", re.M)]


@contextlib.contextmanager
def _locked(path: Path):
    """Several agents may write at once, so writes take turns. Do not nest."""
    with open(path, "a+") as f:
        if os.name == "nt":
            import msvcrt
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_LOCK, 1)
            try:
                yield
            finally:
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(f, fcntl.LOCK_UN)


# ---------------------------------------------------------------- Holon

class Holon:
    def __init__(self, root):
        self.root = Path(root).expanduser().resolve()
        self.dir = self.root / DIRNAME
        if not self.dir.is_dir():
            raise HolonError(tr("{0} has no {1}/. Run `holon init` there first.", self.root, DIRNAME))

    # ---- Finding and creating

    @staticmethod
    def find(start=None) -> Holon:
        env = os.environ.get("HOLON_DIR")
        if env and start is None:
            return Holon(env)
        p = Path(start or os.getcwd()).expanduser().resolve()
        for d in (p, *p.parents):
            if (d / DIRNAME).is_dir():
                return Holon(d)
        raise HolonError(tr("No {0}/ in {1} or above it. Run `holon init` in the project folder first.", DIRNAME, p))

    @staticmethod
    def init(root, title: str = "", owner: str = "", lang: str = "") -> Holon:
        root = Path(root).expanduser().resolve()
        d, lang = root / DIRNAME, lang or current()
        if d.exists():
            raise HolonError(tr("{0} already exists.", d))
        for sub in KIND_DIR.values():
            (d / sub).mkdir(parents=True)

        def t(text, *args):
            return tr_in(lang, text, *args)
        files = {
            "intent.md": dump_doc({"title": title.strip() or root.name, "owner": owner.strip(), "lang": lang}, ""),
            "boundaries.md": "# " + t("Boundaries") + "\n\n" + t("Before any of these, an agent stops and asks. One per line, starting with \"- \". After editing, run `holon sync`.") + "\n\n"
                             + "".join(f"- {t(x)}\n" for x in DEFAULT_BOUNDARIES),
            "rules.md": "# " + t("Rules") + "\n\n" + t("How to work in this project. One per line, starting with \"- \". After editing, run `holon sync`.") + "\n",
            "trace.jsonl": "",
            ".gitignore": ".lock\n*.tmp\nrooms/\n",
            ".gitattributes": "trace.jsonl merge=union\n",
        }
        for name, text in files.items():
            (d / name).write_text(text, "utf-8")
        h = Holon(root)
        h._trace("human", "holon.init", "", t("Created the ledger for \"{0}\"", h.title))
        return h

    def lock(self):
        return _locked(self.dir / ".lock")

    # ---- What people write: intent, boundaries, rules

    def _text(self, name: str) -> str:
        p = self.dir / name
        return p.read_text("utf-8") if p.exists() else ""

    def intent(self) -> tuple[dict, str]:
        return parse_doc(self._text("intent.md"))

    @property
    def title(self) -> str:
        return self.intent()[0].get("title") or self.root.name

    @property
    def owner(self) -> str:
        return self.intent()[0].get("owner") or ""

    @property
    def lang(self) -> str:
        """The language the ledger is written in. Ledgers from before this was recorded are recognised by their text."""
        got = self.intent()[0].get("lang")
        return got if got in ("en", "zh") else "zh" if CJK.search(self._text("intent.md") + self._text("boundaries.md")) else "en"

    def say(self, text: str, *args) -> str:
        return tr_in(self.lang, text, *args)

    def boundaries(self) -> list[str]:
        return _bullets(self._text("boundaries.md"))

    def rules(self) -> list[str]:
        return _bullets(self._text("rules.md"))

    def ancestors(self) -> list[Holon]:
        """Ledgers further up, nearest first. Their boundaries and rules also apply here."""
        return [Holon(d) for d in self.root.parents if (d / DIRNAME).is_dir()]

    # ---- Reading and writing records

    def _path(self, rid: str) -> Path:
        return self.dir / KIND_DIR[rid[0]] / f"{rid}.md"

    def _load(self, path: Path) -> dict:
        meta, body = parse_doc(path.read_text("utf-8"))
        rec = dict(meta)
        rec.setdefault("id", path.stem)
        rec["_body"], rec["_sections"] = body, sections(body)
        if rec.get("applies") == "charter":  # nothing but the new texts inside, so show those as the decision
            rec["_sections"].setdefault("decision", build_body([(k, rec["_sections"].get(k)) for k in CHARTER], self.lang).replace("## ", ""))
        return rec

    def _all(self, kind: str) -> list[dict]:
        paths = [p for p in (self.dir / KIND_DIR[kind]).glob(f"{kind}-*.md") if re.fullmatch(r"\d+", p.stem[2:])]
        return [self._load(p) for p in sorted(paths, key=lambda p: int(p.stem[2:]))]

    def get(self, rid: str, kind: str | None = None) -> dict:
        rid = (rid or "").strip().upper()
        if not re.fullmatch(r"[GDB]-\d+", rid):
            raise HolonError(self.say("{0} is not a valid id. Ids look like G-001, D-003 or B-002.", repr(rid)))
        if kind and rid[0] != kind:
            raise HolonError(self.say({"G": "{0} is not a goal.", "D": "{0} is not a decision.", "B": "{0} is not a question."}[kind], rid))
        p = self._path(rid)
        if not p.exists():
            raise HolonError(self.say("{0} was not found.", rid))
        return self._load(p)

    def _next_id(self, kind: str) -> str:
        nums = [int(p.stem[2:]) for p in (self.dir / KIND_DIR[kind]).glob(f"{kind}-*.md") if p.stem[2:].isdigit()]
        return f"{kind}-{max(nums, default=0) + 1:03d}"

    def _replace(self, p: Path, text: str) -> None:
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_text(text, "utf-8")
        os.replace(tmp, p)

    def _write(self, meta: dict, body: str) -> None:
        p = self._path(meta["id"])
        p.parent.mkdir(parents=True, exist_ok=True)  # git does not keep empty folders
        self._replace(p, dump_doc(meta, body))

    # ---- Goals and progress: how far did we get (agents write directly)

    def goals(self) -> list[dict]:
        return self._all("G")

    def update_goal(self, actor: str, id: str | None = None, title: str | None = None,
                    status: str | None = None, now_text: str | None = None,
                    next_text: str | None = None, parent: str | None = None) -> dict:
        if status is not None and status not in GOAL_STATUS:
            raise HolonError(self.say("status must be one of {0}.", ", ".join(GOAL_STATUS)))
        with self.lock():
            if id:
                rec = self.get(id, "G")
                meta, secs, created = _meta_only(rec), rec["_sections"], False
            else:
                if not (title or "").strip():
                    raise HolonError(self.say("A new goal needs a title. To update an existing one, give its id."))
                meta = {"id": self._next_id("G"), "title": "", "status": "todo", "parent": "",
                        "created_at": now(), "created_by": actor}
                secs, created = {}, True
            if title and title.strip():
                meta["title"] = title.strip()
            if status:
                meta["status"] = status
            if parent is not None:
                meta["parent"] = self._check_parent(meta["id"], parent)
            meta["updated_at"], meta["updated_by"] = now(), actor
            cur = now_text if now_text is not None else secs.get("now", "")
            nxt = next_text if next_text is not None else secs.get("next", "")
            extra = [(h, t) for h, t in secs.items() if h not in ("now", "next", "")]
            self._write(meta, build_body([("now", cur), ("next", nxt), *extra], self.lang))
            what = self.say("New goal \"{0}\"", meta["title"]) if created else self.say("Updated \"{0}\" → {1}", meta["title"], meta["status"])
            self._trace(actor, "goal.create" if created else "goal.update", meta["id"],
                        what + (self.say(": ") + cur.strip() if now_text else ""))
        return self.get(meta["id"])

    def _check_parent(self, gid: str, parent: str) -> str:
        parent = (parent or "").strip().upper()
        if not parent:
            return ""
        seen = {gid}
        cur = parent
        while cur:
            if cur in seen:
                raise HolonError(self.say("Putting {0} under {1} would create a loop.", gid, parent))
            seen.add(cur)
            cur = self.get(cur, "G").get("parent", "")
        return parent

    # ---- Decisions: what did we settle on (agents propose, a person confirms)

    def decisions(self, status: str | None = None) -> list[dict]:
        ds = self._all("D")
        return [d for d in ds if d.get("status") == status] if status else ds

    def propose_decision(self, actor: str, title: str, decision: str, why: str,
                         alternatives: str = "", goal: str = "", supersedes: str = "") -> dict:
        if not all(s and s.strip() for s in (title, decision, why)):
            raise HolonError(self.say("A proposal needs a title, a decision and a reason."))
        with self.lock():
            goal = (goal or "").strip().upper()
            supersedes = (supersedes or "").strip().upper()
            if goal:
                self.get(goal, "G")
            if supersedes and self.get(supersedes, "D").get("status") != "confirmed":
                raise HolonError(self.say("supersedes must name a confirmed decision, and {0} is not one.", supersedes))
            meta = {"id": self._next_id("D"), "title": title.strip(), "status": "proposed",
                    "goal": goal, "supersedes": supersedes, "proposed_by": actor, "proposed_at": now()}
            self._write(meta, build_body([("decision", decision), ("why", why), ("alternatives", alternatives)], self.lang))
            self._trace(actor, "decision.propose", meta["id"], self.say("Proposed \"{0}\"", meta["title"]))
        return self.get(meta["id"])

    def propose_charter(self, actor: str, why: str, intent: str = "", boundaries: list[str] | None = None, rules: list[str] | None = None) -> dict:
        """Proposes new texts for intent.md, boundaries.md or rules.md. They are written only once a person confirms."""
        def lines(xs):
            return "\n".join("- " + " ".join(str(x).split()).lstrip("- ") for x in xs if str(x).strip())
        parts = {"intent": re.sub(r"^#{1,2}\s", "### ", (intent or "").strip(), flags=re.M),
                 "boundaries": lines(boundaries or []), "rules": lines(rules or [])}
        if not any(parts.values()) or not (why or "").strip():
            raise HolonError(self.say("Give at least one of intent, boundaries and rules, and a reason."))
        names = ", ".join(heading(k, self.lang) for k in CHARTER if parts[k])
        with self.lock():
            meta = {"id": self._next_id("D"), "title": self.say("Project charter: {0}", names), "status": "proposed", "applies": "charter",
                    "proposed_by": actor, "proposed_at": now()}
            self._write(meta, build_body([*((k, parts[k]) for k in CHARTER), ("why", why)], self.lang))
            self._trace(actor, "decision.propose", meta["id"], self.say("Proposed \"{0}\"", meta["title"]))
        return self.get(meta["id"])

    def _apply_charter(self, rec: dict) -> None:
        s = rec["_sections"]
        if s.get("intent"):
            self._replace(self.dir / "intent.md", dump_doc(self.intent()[0], re.sub(r"^###\s", "## ", s["intent"], flags=re.M)))
        for k in ("boundaries", "rules"):
            if s.get(k):  # keep the introduction above the list, replace the list
                head = re.split(r"(?m)^\s*[-*]\s+", self._text(f"{k}.md"), maxsplit=1)[0].rstrip()
                self._replace(self.dir / f"{k}.md", (head or f"# {heading(k, self.lang)}") + "\n\n" + s[k] + "\n")

    def decide(self, rid: str, confirm: bool, by: str, note: str = "") -> dict:
        """For people only: confirm or reject a proposal. Confirming one with supersedes retires the old decision."""
        with self.lock():
            rec = self.get(rid, "D")
            if rec.get("status") != "proposed":
                raise HolonError(self.say("{0} is {1}. Only proposals can be confirmed or rejected.", rec["id"], rec.get("status")))
            meta = _meta_only(rec)
            meta["status"] = "confirmed" if confirm else "rejected"
            meta["decided_by"], meta["decided_at"] = by, now()
            body = rec["_body"]
            if note.strip():
                body = body.rstrip() + f"\n\n## {heading('confirm_note' if confirm else 'reject_note', self.lang)}\n{note.strip()}"
            self._write(meta, body)
            if confirm and meta.get("supersedes"):
                old = self.get(meta["supersedes"], "D")
                om = _meta_only(old)
                om["status"], om["superseded_by"] = "superseded", meta["id"]
                self._write(om, old["_body"])
            if confirm and meta.get("applies") == "charter":
                self._apply_charter(rec)
            self._trace(by, "decision.confirm" if confirm else "decision.reject", meta["id"],
                        self.say("Confirmed \"{0}\"" if confirm else "Rejected \"{0}\"", meta["title"]))
        if confirm and meta.get("applies") == "charter":
            from ..agents.connect import sync
            sync(self)
        return self.get(meta["id"])

    # ---- Briefs: questions handed to a person

    def briefs(self, status: str | None = None) -> list[dict]:
        bs = self._all("B")
        return [b for b in bs if b.get("status") == status] if status else bs

    def escalate(self, actor: str, title: str, question: str, options: str = "",
                 recommendation: str = "", goal: str = "") -> dict:
        if not (title or "").strip() or not (question or "").strip():
            raise HolonError(self.say("A question needs a title and a question."))
        with self.lock():
            goal = (goal or "").strip().upper()
            if goal:
                self.get(goal, "G")
            meta = {"id": self._next_id("B"), "title": title.strip(), "status": "open", "goal": goal,
                    "raised_by": actor, "raised_at": now()}
            self._write(meta, build_body([("question", question), ("options", options), ("recommendation", recommendation)], self.lang))
            self._trace(actor, "brief.raise", meta["id"], self.say("Asked for a decision: \"{0}\"", meta["title"]))
        return self.get(meta["id"])

    def answer(self, rid: str, by: str, answer: str) -> dict:
        if not (answer or "").strip():
            raise HolonError(self.say("The answer is empty."))
        with self.lock():
            rec = self.get(rid, "B")
            if rec.get("status") != "open":
                raise HolonError(self.say("{0} has already been answered.", rec["id"]))
            meta = _meta_only(rec)
            meta["status"], meta["answered_by"], meta["answered_at"] = "answered", by, now()
            self._write(meta, rec["_body"].rstrip() + f"\n\n## {heading('answer', self.lang)}\n{answer.strip()}")
            self._trace(by, "brief.answer", meta["id"], self.say("Answered \"{0}\": {1}", meta["title"], answer.strip()))
        return self.get(meta["id"])

    # ---- Activity log: append-only

    def _trace(self, actor: str, action: str, target: str, summary: str) -> None:
        entry = {"at": now(), "actor": actor, "action": action, "target": target, "summary": summary}
        with open(self.dir / "trace.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def log(self, actor: str, summary: str, goal: str = "") -> None:
        if not (summary or "").strip():
            raise HolonError(self.say("The entry is empty."))
        with self.lock():
            goal = (goal or "").strip().upper()
            if goal:
                self.get(goal, "G")
            self._trace(actor, "log", goal, summary.strip())

    def trace(self, limit: int = 20) -> list[dict]:
        out = []
        for line in self._text("trace.jsonl").splitlines()[-limit:]:
            try:
                out.append(json.loads(line))
            except ValueError:
                continue
        return out
