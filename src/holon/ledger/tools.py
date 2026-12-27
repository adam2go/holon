"""The MCP server. Any agent that speaks MCP reads and writes the same ledger through it.

Two kinds of writing:
- Progress (how far did we get): agents write it directly.
- Decisions, and the project's intent, boundaries and rules: agents can only propose; they take effect once a
  person confirms. Clients with elicitation support show the person a dialog, outside the agent's reach.
  Otherwise the person confirms in the office or in a terminal.

In a project without a ledger the server offers no tools (see idle.py), so one global entry is safe for every project.
"""
from __future__ import annotations

import os
from typing import Annotated, Literal, Optional

import mcp.types as types
from mcp.server.fastmcp import Context, FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from pydantic import BaseModel, Field

from .brief import render_brief, render_record
from .store import Holon, HolonError

INSTRUCTIONS = """This server holds the ledger of the current project: goals and progress, decisions, boundaries and rules, shared by one person and any number of agents and sessions.
1. Call holon_brief before you start. It wins over your own memory.
2. Do not reopen decisions in force. To overturn one, propose a new one with supersedes.
3. When the person settles something, record it with holon_propose_decision. It takes effect once the person confirms; you cannot confirm it yourself.
4. At a boundary, stop and use holon_escalate.
5. Before you finish, write progress back with holon_update_goal: where things stand, and the next step.
Write ledger texts in the language the ledger already uses."""

mcp = FastMCP("holon", instructions=INSTRUCTIONS, log_level="WARNING")


def _holon() -> Holon:
    try:
        return Holon.find()
    except HolonError as e:
        raise ToolError(str(e)) from e


def _actor(ctx: Context) -> str:
    if os.environ.get("HOLON_ACTOR"):
        return os.environ["HOLON_ACTOR"]
    try:
        return ctx.session.client_params.clientInfo.name or "agent"
    except Exception:
        return "agent"


def _run(fn, *a, **kw):
    try:
        return fn(*a, **kw)
    except HolonError as e:
        raise ToolError(str(e)) from e


# ---------------------------------------------------------------- Reading

@mcp.tool()
def holon_brief() -> str:
    """Read the shared situation of this project: intent, boundaries, rules, the goal tree with progress,
    decisions in force, proposals and questions waiting for the person, and recent activity from all agents.
    Call this FIRST in every session before doing any work, and again whenever you are unsure
    what has already been decided or what another agent has done."""
    return render_brief(_holon())


@mcp.tool()
def holon_get(id: Annotated[str, Field(description="G-xxx goal, D-xxx decision, or B-xxx question for the person")]) -> str:
    """Read one record in full: a goal (G-xxx), a decision (D-xxx, with its reasons and the
    options considered), or a question to the person (B-xxx, with the answer if there is one)."""
    return render_record(_run(_holon().get, id))


# ---------------------------------------------------------------- Progress (takes effect at once)

@mcp.tool()
def holon_update_goal(
    ctx: Context,
    id: Annotated[Optional[str], Field(description="Goal to update, e.g. G-003. Leave empty to create a new goal.")] = None,
    title: Annotated[Optional[str], Field(description="Name of the goal. Required for a new one.")] = None,
    status: Annotated[Optional[Literal["todo", "doing", "blocked", "done", "dropped"]], Field(description="Current status.")] = None,
    now: Annotated[Optional[str], Field(description="Where things stand: 1-3 sentences for someone who was never involved. Replaces the old text.")] = None,
    next: Annotated[Optional[str], Field(description="The next concrete action.")] = None,
    parent: Annotated[Optional[str], Field(description="Parent goal, to place this one in the goal tree.")] = None,
) -> str:
    """Write back progress: create a goal (omit id, give title) or update one (give id).
    Call at the end of every work session for each goal you moved, and whenever a status changes.
    Takes effect immediately; agents may write it freely. Keep 'now' current, it is not a diary."""
    h = _holon()
    g = _run(h.update_goal, _actor(ctx), id=id, title=title, status=status,
             now_text=now, next_text=next, parent=parent)
    return h.say("Saved {0} \"{1}\" → {2}", g["id"], g.get("title", ""), g.get("status"))


# ---------------------------------------------------------------- Proposals (take effect once a person confirms)

class _Confirm(BaseModel):
    confirm: bool = Field(description="Confirm this? Every agent in this project will follow it.")
    note: str = Field(default="", description="A note, or the reason for rejecting it (optional)")


async def _ask_human(ctx: Context, h: Holon, d: dict, actor: str) -> Optional[str]:
    """Shows the person a dialog when the client supports elicitation. Returns the outcome, or None when it cannot ask."""
    try:
        can = ctx.session.check_client_capability(
            types.ClientCapabilities(elicitation=types.ElicitationCapability()))
    except Exception:
        can = False
    if not can:
        return None
    s = d["_sections"]
    msg = (h.say("{0} proposes ({1}): {2}", actor, d["id"], d.get("title", "")) + "\n\n" + s.get("decision", "")
           + "\n\n" + h.say("Why") + h.say(": ") + s.get("why", "")
           + ("\n" + h.say("Replaces: {0}", d["supersedes"]) if d.get("supersedes") else "")
           + "\n\n" + h.say("Once confirmed, every agent in this project follows it."))
    try:
        res = await ctx.elicit(message=msg, schema=_Confirm)
    except Exception:
        return None
    try:
        client = ctx.session.client_params.clientInfo.name
    except Exception:
        client = "client"
    if res.action == "accept":
        by, ok, note = f"human (dialog in {client})", res.data.confirm, res.data.note
        h.decide(d["id"], ok, by, note)
        return (h.say("The person confirmed {0}. It is in force now.", d["id"]) if ok
                else h.say("The person rejected {0}.", d["id"])) + (" " + note if note else "")
    return h.say("The person has not decided yet. {0} stays a proposal and is not in force.", d["id"])


async def _proposed(ctx: Context, h: Holon, d: dict, actor: str, ask: bool) -> str:
    if ask and (result := await _ask_human(ctx, h, d, actor)):
        return result
    return h.say("Recorded as proposal {0} \"{1}\", not in force until the person confirms. Tell the person: confirm it in the office (run `holon`), "
                 "or run `holon confirm {0}` in a terminal. Never confirm it for them.", d["id"], d.get("title", ""))


@mcp.tool()
async def holon_propose_decision(
    ctx: Context,
    title: Annotated[str, Field(description="One sentence saying what was chosen, e.g. \"Store data as Markdown files\".")],
    decision: Annotated[str, Field(description="The decision itself.")],
    why: Annotated[str, Field(description="The reason.")],
    alternatives: Annotated[str, Field(description="Options considered but not chosen, and why not.")] = "",
    goal: Annotated[str, Field(description="Related goal, e.g. G-002.")] = "",
    supersedes: Annotated[str, Field(description="Confirmed decision this one replaces, e.g. D-004.")] = "",
    ask_human_now: Annotated[bool, Field(description="Ask the person right away in a dialog. Set to false when nobody is there, as in unattended runs.")] = True,
) -> str:
    """Record a decision as a PROPOSAL. Use when the person makes a call in the conversation
    ("let's go with this", "no X", "就这样", "定了"), or when a choice is needed that other sessions and agents
    must follow (direction, scope, naming, tech choice, standard, priority). Not for routine progress.
    It only takes effect after the person confirms; you can never confirm it yourself.
    To overturn a confirmed decision, propose a new one with supersedes=<old id>."""
    h, actor = _holon(), _actor(ctx)
    d = _run(h.propose_decision, actor, title, decision, why, alternatives, goal, supersedes)
    return await _proposed(ctx, h, d, actor, ask_human_now)


@mcp.tool()
async def holon_propose_charter(
    ctx: Context,
    why: Annotated[str, Field(description="Why this text, and what it is based on.")],
    intent: Annotated[str, Field(description="What the project is for, how to tell that it is done, and why it matters. Short. Replaces the old text.")] = "",
    boundaries: Annotated[Optional[list[str]], Field(description="The complete new list of things agents must ask about first.")] = None,
    rules: Annotated[Optional[list[str]], Field(description="The complete new list of working rules.")] = None,
    ask_human_now: Annotated[bool, Field(description="Ask the person right away in a dialog. Set to false when nobody is there.")] = True,
) -> str:
    """Propose the project's intent, boundaries or rules. Use when the brief says the intent is not written yet
    and you understand the project well enough, or when the person states a lasting rule ("always…", "never…").
    Only what you pass is replaced, and only after the person confirms. Never edit these files directly."""
    h, actor = _holon(), _actor(ctx)
    d = _run(h.propose_charter, actor, why, intent, boundaries, rules)
    return await _proposed(ctx, h, d, actor, ask_human_now)


# ---------------------------------------------------------------- Handing over to the person

@mcp.tool()
def holon_escalate(
    ctx: Context,
    title: Annotated[str, Field(description="One sentence: what the person has to decide.")],
    question: Annotated[str, Field(description="Background and question: why a person is needed, where it is stuck.")],
    options: Annotated[str, Field(description="The options and what each one leads to.")] = "",
    recommendation: Annotated[str, Field(description="Your suggestion and the reason.")] = "",
    goal: Annotated[str, Field(description="Related goal.")] = "",
) -> str:
    """Stop and hand a question to the person. Use when the work touches a boundary listed in holon_brief,
    or needs a call only the person can make. Write it so the person can decide in 30 seconds:
    the question, the options with consequences, and your recommendation.
    Then stop work on that item until it is answered."""
    h = _holon()
    b = _run(h.escalate, _actor(ctx), title, question, options, recommendation, goal)
    return h.say("Handed to the person: {0} \"{1}\". Do not go ahead with this until it is answered.", b["id"], b.get("title", ""))


@mcp.tool()
def holon_log(
    ctx: Context,
    summary: Annotated[str, Field(description="One sentence: what happened.")],
    goal: Annotated[str, Field(description="Related goal.")] = "",
) -> str:
    """Append a short entry to the shared activity log: a notable action, a finding, or a hand-off note
    for the next session or agent. Progress itself belongs in holon_update_goal."""
    h = _holon()
    _run(h.log, _actor(ctx), summary, goal)
    return h.say("Noted.")
