"""Renders .holon/ as text for agents and people."""
from __future__ import annotations

import re

from ..i18n import tr
from .store import Holon, heading, now

ICON = {"todo": "[ ]", "doing": "[~]", "blocked": "[!]", "done": "[x]", "dropped": "[-]"}


def short(s: str, n: int = 120) -> str:
    s = " ".join((s or "").split())
    return s if len(s) <= n else s[: n - 1] + "…"


def inherited(h: Holon, attr: str) -> list[str]:
    out = []
    for anc in reversed(h.ancestors()):
        out += [h.say("{0} (inherited from \"{1}\")", x, anc.title) for x in getattr(anc, attr)()]
    return out + getattr(h, attr)()


def goal_tree(h: Holon, goals: list[dict]) -> list[str]:
    ids = {g["id"] for g in goals}
    kids: dict[str, list[dict]] = {}
    for g in goals:
        p = g.get("parent", "")
        kids.setdefault(p if p in ids else "", []).append(g)
    lines: list[str] = []

    def walk(pid: str, depth: int) -> None:
        for g in kids.get(pid, []):
            s = g["_sections"]
            line = f"{'  ' * depth}- {ICON.get(g.get('status', ''), '[?]')} {g['id']} {g.get('title', '')}"
            if s.get("now"):
                line += h.say(" — now: {0}", short(s["now"]))
            if s.get("next") and g.get("status") not in ("done", "dropped"):
                line += h.say(" | next: {0}", short(s["next"], 80))
            lines.append(line)
            walk(g["id"], depth + 1)

    walk("", 0)
    return lines or ["- " + h.say("(no goals yet)")]


def render_brief(h: Holon, trace_n: int = 8) -> str:
    _, body = h.intent()
    say, none = h.say, ["- " + h.say("(none)")]
    out = [
        "# " + say("Project brief · {0}", h.title),
        "_" + say("Generated {0}. This is the shared context of the project. It wins over your own memory and over chat history.", now()) + "_",
        "",
        "## " + say("Intent"),
        re.sub(r"^## ", "### ", body.strip(), flags=re.M) or say(
            "(Not written yet. Once you understand what this project is for, from the README and from what the person says, offer a short text with holon_propose_charter.)"),
        *(["\n" + say("Owner: {0}", h.owner)] if h.owner else []),
        "",
        "## " + say("Boundaries: stop and ask first (holon_escalate)"),
        *([f"- {b}" for b in inherited(h, "boundaries")] or none),
        "",
        "## " + say("Rules"),
        *([f"- {r}" for r in inherited(h, "rules")] or none),
        "",
        "## " + say("Goals: [ ] to do  [~] in progress  [!] blocked  [x] done"),
        *goal_tree(h, h.goals()),
        "",
    ]
    confirmed = h.decisions("confirmed")
    out += ["## " + say("Decisions in force ({0})", len(confirmed)),
            say("Do not reopen these. To overturn one, propose a new decision with holon_propose_decision and name the old one in supersedes.")]
    out += [f"- {d['id']} {d.get('title', '')}" for d in confirmed] or none
    out.append("")

    if proposed := h.decisions("proposed"):
        out += ["## " + say("Proposals waiting for the person ({0}, not in force yet)", len(proposed))]
        out += [f"- {d['id']} {d.get('title', '')} ({d.get('proposed_by', '?')})" for d in proposed]
        out.append("")

    if open_briefs := h.briefs("open"):
        out += ["## " + say("Questions waiting for the person ({0})", len(open_briefs))]
        out += [f"- {b['id']} {b.get('title', '')} ({b.get('raised_by', '?')})" for b in open_briefs]
        out.append("")

    if trace := h.trace(trace_n):
        out += ["## " + say("Recent activity")]
        out += [f"- {t.get('at', '')[:16].replace('T', ' ')} {t.get('actor', '?')}{say(': ')}{short(t.get('summary', ''), 100)}"
                for t in reversed(trace)]
        out.append("")

    out.append(say("Use holon_get for the full text of a record, for example D-003."))
    return "\n".join(out)


def render_record(rec: dict) -> str:
    meta = [f"{k}: {v}" for k, v in rec.items() if not k.startswith("_") and v not in (None, "")]
    return "\n".join(meta) + "\n\n" + rec["_body"].strip()


def render_pending(h: Holon) -> str:
    """For people: what is waiting for them, in full, so they can decide on the spot."""
    out: list[str] = []

    def part(rec, *keys):
        for k in keys:
            if text := rec["_sections"].get(k):
                out.append(f"  {heading(k, h.lang)}{h.say(': ')}{text}")
    for d in h.decisions("proposed"):
        out += [f"■ {d['id']} {d.get('title', '')}  ({d.get('proposed_by', '?')}, {d.get('proposed_at', '')[:16].replace('T', ' ')})"]
        part(d, "decision", "why", "alternatives")
        if d.get("supersedes"):
            out.append("  " + tr("Replaces: {0}", d["supersedes"]))
        out += [f"  → holon confirm {d['id']}   |   holon reject {d['id']} -m \"…\"", ""]
    for b in h.briefs("open"):
        out += [f"■ {b['id']} {b.get('title', '')}  ({b.get('raised_by', '?')})"]
        part(b, "question", "options", "recommendation")
        out += [f"  → holon answer {b['id']} \"…\"", ""]
    return "\n".join(out).strip() or tr("Nothing is waiting for you.")
